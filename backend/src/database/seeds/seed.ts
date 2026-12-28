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

try {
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
      await tx.company.create({ data: {
        ...company, ...((contact && !contact.archivedAt) ? { contacts: { create: { contactId: contact.id } } } : {}),
      } });
    }
  });
  console.log(`Seeded ${contacts.length} synthetic contacts, ${companies.length} companies and ${users.length} users`);
} finally {
  await db.$disconnect();
}
