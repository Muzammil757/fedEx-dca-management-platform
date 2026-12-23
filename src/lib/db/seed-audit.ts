// Audit rows for the records the seed scripts write directly (payments,
// contact attempts and notes): one row per record that has none, backdated
// to the record and labelled "demo seed", so the audit trail and the audit
// coverage KPI (docs/PLAN.md section 8) cover seeded data like any other.
// Idempotent: a record that already has an audit row is skipped.
import { sql } from "drizzle-orm";
import type { drizzle } from "drizzle-orm/postgres-js";
import type * as schema from "./schema";

type Db = ReturnType<typeof drizzle<typeof schema>>;

const ACTOR = "demo seed";

export async function auditSeededRecords(db: Db, enterpriseId: string) {
  const payments = await db.execute(sql`
    insert into activity_logs (org_id, enterprise_org_id, user_email, user_role, action, entity_type,
      entity_id, entity_name, description, new_values, created_at)
    select c.enterprise_org_id, c.enterprise_org_id, ${ACTOR}, 'system', 'payment', 'payment',
      p.id, c.case_number, 'Seeded payment of ' || p.amount || ' on case ' || c.case_number,
      jsonb_build_object('caseId', c.id, 'amount', p.amount, 'seeded', true), coalesce(p.created_at, p.payment_date)
    from payment_records p join cases c on c.id = p.case_id
    where c.enterprise_org_id = ${enterpriseId}
      and not exists (select 1 from activity_logs l where l.entity_id = p.id)
    returning id`);
  const contacts = await db.execute(sql`
    insert into activity_logs (org_id, enterprise_org_id, user_email, user_role, action, entity_type,
      entity_id, entity_name, description, new_values, created_at)
    select c.enterprise_org_id, c.enterprise_org_id, ${ACTOR}, 'system', 'contact', 'contact_attempt',
      a.id, c.case_number, 'Seeded contact attempt (' || a.outcome || ') on case ' || c.case_number,
      jsonb_build_object('caseId', c.id, 'outcome', a.outcome, 'seeded', true), coalesce(a.created_at, a.attempted_at)
    from contact_attempts a join cases c on c.id = a.case_id
    where c.enterprise_org_id = ${enterpriseId}
      and not exists (select 1 from activity_logs l where l.entity_id = a.id)
    returning id`);
  const notes = await db.execute(sql`
    insert into activity_logs (org_id, enterprise_org_id, user_email, user_role, action, entity_type,
      entity_id, entity_name, description, new_values, created_at)
    select c.enterprise_org_id, c.enterprise_org_id, ${ACTOR}, 'system', 'create', 'note',
      n.id, c.case_number, 'Seeded note on case ' || c.case_number,
      jsonb_build_object('caseId', c.id, 'seeded', true), n.created_at
    from case_notes n join cases c on c.id = n.case_id
    where c.enterprise_org_id = ${enterpriseId}
      and not exists (select 1 from activity_logs l where l.entity_id = n.id)
    returning id`);
  return { payments: payments.length, contacts: contacts.length, notes: notes.length };
}
