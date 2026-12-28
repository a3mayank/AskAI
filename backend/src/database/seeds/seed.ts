import { createActionRegistry } from '../../registry/index.ts';
import { createDatabaseClient } from '../client.ts';

const contacts = [
  { id: 'contact-001', firstName: 'Sarah', lastName: 'Morgan', email: 'sarah@example.test', phone: '+15550101001' },
  { id: 'contact-002', firstName: 'Alex', lastName: 'Chen', email: 'alex@example.test', phone: '+15550101002' },
  { id: 'contact-003', firstName: 'Jordan', lastName: 'Patel', email: 'jordan@example.test', phone: null },
];
const users = [
  { id: 'user-001', name: 'Taylor Reed', email: 'taylor@example.test' },
  { id: 'user-002', name: 'Sam Wilson', email: 'sam@example.test' },
];
const companies = [
  { id: 'company-001', name: 'Northstar Design', domain: 'northstar.example.test', industry: 'Design', managerId: users[0]!.id },
  { id: 'company-002', name: 'Willow Works', domain: 'willow.example.test', industry: 'Retail', managerId: users[1]!.id },
];

const db = createDatabaseClient();
const registry = createActionRegistry();
const run = (key: string, input: Record<string, unknown>) =>
  registry.get(key).execute(input, { db, confirmed: true }) as Promise<Record<string, unknown>>;

let seededModules = 3; // Contacts, Companies, Users above

async function seedIfEmpty(label: string, hasData: () => Promise<boolean>, fn: () => Promise<void>) {
  if (await hasData()) return;
  await fn();
  seededModules++;
  console.log(`  seeded ${label}`);
}

try {
  // Base workspace people & organizations (M01 Contacts, M02 Companies, M48 Users)
  await db.$transaction(users.map((user) => db.user.upsert({ where: { id: user.id }, create: user, update: {} })));
  await db.$transaction(contacts.map((contact) => db.contact.upsert({
    where: { id: contact.id },
    create: { ...contact, createdAt: new Date('2026-01-01T00:00:00Z'), updatedAt: new Date('2026-01-01T00:00:00Z') },
    update: {},
  })));
  await db.$transaction(async (tx) => {
    for (const [index, company] of companies.entries()) {
      if (await tx.company.findUnique({ where: { id: company.id } })) continue;
      const contact = await tx.contact.findUnique({ where: { id: contacts[index]!.id } });
      await tx.company.create({
        data: {
          ...company,
          ...((contact && !contact.archivedAt) ? { contacts: { create: { contactId: contact.id } } } : {}),
        },
      });
    }
  });

  const contactId = contacts[0]!.id;
  const secondContactId = contacts[1]!.id;
  const hostId = users[0]!.id;
  const currency = 'USD';

  // M03 Leads
  await seedIfEmpty('leads', async () => (await db.lead.count()) > 0, async () => {
    await run('leads.create', { name: 'Sarah Morgan', email: 'sarah@example.test', contactId, source: 'Facebook campaign' });
    await run('leads.create', { name: 'Rae Lane', email: 'rae@example.test', source: 'Website form' });
  });

  // M05 Pipelines & M04 Opportunities
  let pipelineId: string | undefined;
  let stageId: string | undefined;
  await seedIfEmpty('pipelines', async () => (await db.pipeline.count()) > 0, async () => {
    const p = await run('pipelines.create', { name: 'Direct Sales', stages: ['Discovery', 'Proposal'] });
    pipelineId = String(p.id);
    const stages = p.stages as { id: string }[] | undefined;
    stageId = stages?.[1]?.id ?? stages?.[0]?.id;
  });
  await seedIfEmpty('opportunities', async () => (await db.opportunity.count()) > 0, async () => {
    if (stageId) {
      await run('opportunities.create', { name: 'Northstar Renewal', amount: 4800, stageId });
    } else {
      await run('opportunities.create', { name: 'Northstar Renewal', amount: 4800 });
    }
    await run('opportunities.create', { name: 'West Expansion', amount: 2400 });
  });

  // M06 Tasks
  await seedIfEmpty('tasks', async () => (await db.task.count()) > 0, async () => {
    await run('tasks.create', { title: 'Follow up with Sarah Morgan', priority: 'high', contactId, companyId: companies[0]!.id });
    await run('tasks.create', { title: 'Check venue for workshop', priority: 'normal' });
  });

  // M07 Notes
  await seedIfEmpty('notes', async () => (await db.note.count()) > 0, async () => {
    const n = await run('notes.create', { body: 'Buyer prefers morning calls after 10 AM.' });
    await run('notes.attach', { noteId: n.id, recordType: 'contact', recordId: contactId });
  });

  // M08 Tags
  await seedIfEmpty('tags', async () => (await db.tag.count()) > 0, async () => {
    const t = await run('tags.create', { name: 'VIP', color: '#4361ee' });
    await run('tags.apply', { tagId: t.id, recordType: 'contact', recordId: contactId });
    await run('tags.create', { name: 'Early adopter', color: '#10b981' });
  });

  // M09 Smart Lists
  await seedIfEmpty('smart_lists', async () => (await db.smartList.count()) > 0, async () => {
    await run('smart_lists.create', {
      name: 'Example test contacts',
      recordType: 'contact',
      rules: [{ field: 'email', operator: 'contains', value: '@example.test' }],
    });
  });

  // M10 Custom Fields
  await seedIfEmpty('custom_fields', async () => (await db.customField.count()) > 0, async () => {
    const f = await run('custom_fields.create', { recordType: 'contact', label: 'Renewal Amount', type: 'number' });
    await run('custom_fields.set_value', { fieldId: f.id, recordId: contactId, value: 850 });
  });

  // M11 Conversations, M12 SMS, M13 Email
  await seedIfEmpty('conversations & sms', async () => (await db.crmThread.count({ where: { channel: 'sms' } })) > 0, async () => {
    await run('sms.receive', { contactId, body: 'Is the demo still available this week?' });
    await run('sms.draft', { contactId, body: 'Yes, does Tuesday at 10 AM work?' });
  });
  await seedIfEmpty('email', async () => (await db.crmThread.count({ where: { channel: 'email' } })) > 0, async () => {
    await run('email.draft', { contactId, subject: 'Welcome to Ask AI', body: 'Hello Sarah, let us know when you are free for a walkthrough.' });
  });

  // M14 Message Templates
  await seedIfEmpty('templates', async () => (await db.messageTemplate.count()) > 0, async () => {
    await run('templates.create', {
      name: 'Demo invite',
      channel: 'email',
      subject: 'Welcome {{firstName}}',
      body: 'Hello {{firstName}}, are you free on {{day}}?',
    });
    await run('templates.create', {
      name: 'Desk notice',
      channel: 'sms',
      body: 'Hi {{firstName}}, welcome aboard.',
    });
  });

  // M15 Campaigns
  await seedIfEmpty('campaigns', async () => (await db.automation.count({ where: { kind: 'campaign' } })) > 0, async () => {
    await run('campaigns.create', { name: 'Welcome Outreach', contactIds: [contactId, secondContactId] });
  });

  // M16 Workflows
  await seedIfEmpty('workflows', async () => (await db.automation.count({ where: { kind: 'workflow' } })) > 0, async () => {
    await run('workflows.create', { name: 'Qualify Referrals', contactIds: [contactId] });
  });

  // M17 Event Triggers
  await seedIfEmpty('triggers', async () => (await db.eventTrigger.count()) > 0, async () => {
    await run('triggers.create', { name: 'New task alert', eventType: 'task.created' });
  });

  // M18 Forms
  await seedIfEmpty('forms', async () => (await db.crmForm.count()) > 0, async () => {
    const f = await run('forms.create', { name: 'Volunteer signups' });
    await run('forms.add_field', { formId: f.id, field: { key: 'email', label: 'Work email', type: 'email', required: true } });
  });

  // M19 Surveys
  await seedIfEmpty('surveys', async () => (await db.crmSurvey.count()) > 0, async () => {
    const s = await run('surveys.create', {
      name: 'Customer experience',
      questions: [
        { key: 'used', type: 'yes_no', label: 'Used our service?' },
        { key: 'rating', type: 'rating', label: 'Rate your experience' },
      ],
    });
    await run('surveys.set_branches', { surveyId: s.id, branches: [{ from: 'used', equals: false, to: null }] });
    await run('surveys.publish', { surveyId: s.id });
    await run('surveys.submit', { surveyId: s.id, contactId, requestId: 'seed-survey-1', answers: { used: true, rating: 5 } });
  });

  // M20 Calendars, M22 Availability, M21 Appointments, M23 Booking Pages, M24 Events
  let calendarId: string | undefined;
  await seedIfEmpty('calendars & availability', async () => (await db.bookingCalendar.count()) > 0, async () => {
    const cal = await run('calendars.create', {
      name: 'Discovery calls',
      timezone: 'Asia/Kolkata',
      durationMinutes: 45,
      bufferMinutes: 10,
      hostId,
    });
    calendarId = String(cal.id);
    const weekly = Array.from({ length: 5 }, (_, i) => ({ weekday: i + 1, start: '09:00', end: '17:00' }));
    await run('availability.set_weekly', { calendarId, weekly });
  });
  if (!calendarId) {
    calendarId = (await db.bookingCalendar.findFirst())?.id;
  }
  await seedIfEmpty('appointments', async () => (await db.appointment.count()) > 0, async () => {
    if (!calendarId) return;
    const slot = new Date();
    slot.setUTCDate(slot.getUTCDate() + 8 + ((7 - slot.getUTCDay()) % 7));
    slot.setUTCHours(10, 0, 0, 0);
    await run('appointments.create', { calendarId, title: 'Discovery call', startsAt: slot.toISOString(), contactIds: [contactId] });
  });
  await seedIfEmpty('booking_pages', async () => (await db.bookingPage.count()) > 0, async () => {
    const bp = await run('booking_pages.create', {
      name: 'Meet the team',
      slug: 'meet-the-team',
      description: 'Choose a time for a product walkthrough.',
    });
    if (calendarId) await run('booking_pages.link_calendar', { pageId: bp.id, calendarId });
  });
  await seedIfEmpty('events', async () => (await db.groupEvent.count()) > 0, async () => {
    const e = await run('events.create', {
      name: 'Open studio workshop',
      location: 'Hall B',
      capacity: 20,
      startsAt: '2035-06-04T10:00:00.000Z',
      endsAt: '2035-06-04T11:00:00.000Z',
    });
    await run('events.register', { eventId: e.id, contactId });
  });

  // M25 Products, M26 Prices, M27 Quotes, M28 Invoices, M29 Payments, M30 Subscriptions, M31 Coupons, M32 Orders, M33 Refunds, M34 Tax Rules
  let productId: string | undefined;
  let priceId: string | undefined;
  let paymentId: string | undefined;
  await seedIfEmpty('products & prices', async () => (await db.catalogProduct.count()) > 0, async () => {
    const p = await run('products.create', { name: 'Studio notebook', sku: 'NOTE', quantity: 18, description: 'A5 dotted journal' });
    productId = String(p.id);
    await run('prices.create', { productId, name: 'Retail', amountMinor: 1250, currency });
    const monthly = await run('prices.create', { productId, name: 'Monthly club', amountMinor: 950, currency, interval: 'month', trialDays: 7 });
    priceId = String(monthly.id);
  });
  if (!productId) productId = (await db.catalogProduct.findFirst())?.id;
  if (!priceId) priceId = (await db.catalogPrice.findFirst({ where: { interval: 'month' } }))?.id;

  await seedIfEmpty('quotes', async () => (await db.billingDocument.count({ where: { kind: 'quote' } })) > 0, async () => {
    const q = await run('quotes.create', { name: 'Studio starter pack', contactId, currency });
    if (productId) await run('quotes.add_line', { quoteId: q.id, productId, quantity: 2 });
  });
  await seedIfEmpty('invoices & payments', async () => (await db.billingDocument.count({ where: { kind: 'invoice' } })) > 0, async () => {
    const inv = await run('invoices.create', { name: 'Monthly retainer', contactId, currency });
    if (productId) await run('invoices.add_line', { invoiceId: inv.id, productId, quantity: 2 });
    await run('invoices.set_due_date', { invoiceId: inv.id, dueAt: '2035-07-01T00:00:00.000Z' });
    await run('invoices.issue', { invoiceId: inv.id });
    const req = await run('payments.create_request', { invoiceId: inv.id, amountMinor: 2500 });
    const pay = await run('payments.record', { requestId: req.id, reference: 'seed-payment-001', amountMinor: 2500, status: 'succeeded' });
    paymentId = String(pay.id);
    await run('payments.allocate', { paymentId, invoiceId: inv.id, amountMinor: 2000 });
  });
  if (!paymentId) paymentId = (await db.simulatedPayment.findFirst())?.id;

  await seedIfEmpty('subscriptions', async () => (await db.crmSubscription.count()) > 0, async () => {
    if (priceId) await run('subscriptions.create', { contactId, priceId, quantity: 1 });
  });
  await seedIfEmpty('coupons', async () => (await db.salesCoupon.count()) > 0, async () => {
    await run('coupons.create', { code: 'WELCOME10', discountBps: 1000, maxUses: 50 });
  });
  await seedIfEmpty('orders', async () => (await db.salesOrder.count()) > 0, async () => {
    const o = await run('orders.create', { name: 'Winter kit', contactId, currency });
    if (productId) await run('orders.add_line', { orderId: o.id, productId, quantity: 1 });
  });
  await seedIfEmpty('refunds', async () => (await db.crmRefund.count()) > 0, async () => {
    const inv = await run('invoices.create', { name: 'Refundable deposit', contactId, currency });
    if (productId) await run('invoices.add_line', { invoiceId: inv.id, productId, quantity: 1 });
    await run('invoices.set_due_date', { invoiceId: inv.id, dueAt: '2035-07-15T00:00:00.000Z' });
    await run('invoices.issue', { invoiceId: inv.id });
    const req = await run('payments.create_request', { invoiceId: inv.id, amountMinor: 500 });
    const credit = await run('payments.record', { requestId: req.id, reference: 'seed-refundable-001', amountMinor: 500, status: 'succeeded' });
    await run('refunds.create', { paymentId: credit.id, reason: 'Partial credit', amountMinor: 500 });
  });
  await seedIfEmpty('tax_rules', async () => (await db.salesTaxRule.count()) > 0, async () => {
    await run('tax_rules.create', { name: 'California city levy', region: 'CA', rateBps: 750 });
  });

  // M35 Websites, M36 Funnels, M37 Landing Pages, M38 Blogs, M39 Media Assets
  await seedIfEmpty('websites', async () => (await db.webContent.count({ where: { kind: 'websites' } })) > 0, async () => {
    const w = await run('websites.create', { name: 'Studio journal', slug: 'studio-journal' });
    await run('websites.add_page', { websiteId: w.id, page: { name: 'Welcome', body: 'Meet the team and explore our work.' } });
  });
  await seedIfEmpty('funnels', async () => (await db.webContent.count({ where: { kind: 'funnels' } })) > 0, async () => {
    await run('funnels.create', { name: 'Autumn leads', slug: 'autumn-leads' });
  });
  await seedIfEmpty('landing_pages', async () => (await db.webContent.count({ where: { kind: 'landing_pages' } })) > 0, async () => {
    await run('landing_pages.create', { name: 'Join us', slug: 'join-us', body: 'Reserve your spot for the next live demo.' });
  });
  await seedIfEmpty('blogs', async () => (await db.webContent.count({ where: { kind: 'blogs' } })) > 0, async () => {
    const b = await run('blogs.create', { name: 'Behind the scenes', slug: 'behind-the-scenes', body: 'A look inside our design workflow.' });
    await run('blogs.assign_author', { postId: b.id, authorId: hostId });
  });
  await seedIfEmpty('media_assets', async () => (await db.mediaFile.count()) > 0, async () => {
    await run('media_assets.upload', { name: 'welcome.txt', mime: 'text/plain', base64: Buffer.from('Synthetic welcome guide').toString('base64') });
  });

  // M40 Courses, M41 Lessons, M42 Enrollments
  let courseId: string | undefined;
  await seedIfEmpty('courses & lessons', async () => (await db.workspaceRecord.count({ where: { kind: 'courses' } })) > 0, async () => {
    const c = await run('courses.create', { name: 'CRM Foundations', description: 'Learn core workflows across Ask AI.' });
    courseId = String(c.id);
    const updated = await run('courses.add_section', { courseId, name: 'Getting started' });
    const sectionId = (updated.sections as { id: string }[])[0]!.id;
    await run('lessons.create', { courseId, sectionId, name: 'Navigating your workspace', content: 'Start with Contacts and Companies.' });
    await run('courses.publish', { courseId });
  });
  if (!courseId) courseId = (await db.workspaceRecord.findFirst({ where: { kind: 'courses' } }))?.id;
  await seedIfEmpty('enrollments', async () => (await db.workspaceRecord.count({ where: { kind: 'enrollments' } })) > 0, async () => {
    if (courseId) await run('enrollments.enroll', { courseId, contactId });
  });

  // M43 Communities, M44 Memberships, M45 Reviews, M46 Business Listings, M47 Support Tickets, M49 Teams, M50 Reports
  await seedIfEmpty('communities', async () => (await db.workspaceRecord.count({ where: { kind: 'communities' } })) > 0, async () => {
    await run('communities.create', { name: 'Makers Club', guidelines: 'Keep discussions constructive and friendly.' });
  });
  await seedIfEmpty('memberships', async () => (await db.workspaceRecord.count({ where: { kind: 'memberships' } })) > 0, async () => {
    await run('memberships.create', { name: 'Library access', description: 'Monthly access to all recorded workshops.' });
  });
  await seedIfEmpty('reviews', async () => (await db.workspaceRecord.count({ where: { kind: 'reviews' } })) > 0, async () => {
    await run('reviews.create', { contactId, message: 'Thanks for visiting! Please share a quick review.' });
  });
  await seedIfEmpty('business_listings', async () => (await db.workspaceRecord.count({ where: { kind: 'business_listings' } })) > 0, async () => {
    await run('business_listings.create', { name: 'Northstar Studio', address: '17 Bell Street', phone: '+12025550109' });
  });
  await seedIfEmpty('support_tickets', async () => (await db.workspaceRecord.count({ where: { kind: 'support_tickets' } })) > 0, async () => {
    await run('support_tickets.create', { name: 'Missing invoice receipt', requester: 'sarah@example.test', description: 'Customer requested a PDF copy.' });
  });
  await seedIfEmpty('teams', async () => (await db.workspaceRecord.count({ where: { kind: 'teams' } })) > 0, async () => {
    await run('teams.create', { name: 'Weekend crew' });
  });
  await seedIfEmpty('reports', async () => (await db.workspaceRecord.count({ where: { kind: 'reports' } })) > 0, async () => {
    await run('reports.create', { name: 'Address book size', metric: 'contacts' });
  });

  console.log(`Seed complete (${contacts.length} base contacts, ${companies.length} companies, ${users.length} users; ${seededModules} module groups initialized).`);
} finally {
  await db.$disconnect();
}
