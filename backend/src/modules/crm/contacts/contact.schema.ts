import { z } from 'zod';
import type { Contact } from '../../../database/generated/client.ts';

export const id = z.string().trim().min(1);
export const contactId = z.strictObject({ contactId: id });
export const contactFields = {
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100).nullable().optional(),
  email: z.email().trim().toLowerCase().nullable().optional(),
  phone: z.string().trim().min(1).max(40).nullable().optional(),
};
export const contactSchema = z.object({
  id, firstName: z.string(), lastName: z.string().nullable(),
  email: z.string().nullable(), phone: z.string().nullable(), ownerId: id.nullable(),
  emailAllowed: z.boolean(), smsAllowed: z.boolean(), phoneAllowed: z.boolean(),
  archivedAt: z.iso.datetime().nullable(), mergedIntoId: id.nullable(),
  createdAt: z.iso.datetime(), updatedAt: z.iso.datetime(),
});
export function serializeContact(contact: Contact) {
  return { ...contact, archivedAt: contact.archivedAt?.toISOString() ?? null, createdAt: contact.createdAt.toISOString(), updatedAt: contact.updatedAt.toISOString() };
}
