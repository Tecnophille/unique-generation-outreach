import { sql } from '../db/index.js';

export async function createMessage(input = {}) {
  const name = String(input.name || '').trim().slice(0, 120);
  const email = String(input.email || '').trim().slice(0, 180);
  const phone = String(input.phone || '').trim().slice(0, 40);
  const subject = String(input.subject || '').trim().slice(0, 160);
  const message = String(input.message || '').trim().slice(0, 5000);
  const source = String(input.source || 'website').trim().slice(0, 40);

  if (!message) {
    const err = new Error('Message is required');
    err.status = 400;
    throw err;
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    const err = new Error('A valid email is required');
    err.status = 400;
    throw err;
  }

  await sql(
    `insert into contact_messages (name, email, phone, subject, message, source)
     values ($1, $2, $3, $4, $5, $6)`,
    [name, email, phone, subject, message, source],
  );
  const rows = await sql(
    `select id, name, email, phone, subject, message, source, status, created_at
     from contact_messages
     where email = $1 and message = $2
     order by id desc
     limit 1`,
    [email, message],
  );
  return rows[0];
}

export async function listMessages(limit = 50) {
  return sql(
    `select id, name, email, phone, subject, message, source, status, created_at, read_at
     from contact_messages
     order by created_at desc
     limit $1`,
    [Math.min(Number(limit) || 50, 200)],
  );
}

export async function markRead(id) {
  await sql(
    `update contact_messages
     set status = 'read', read_at = coalesce(read_at, now())
     where id = $1`,
    [id],
  );
  const rows = await sql(
    `select id, status, read_at from contact_messages where id = $1 limit 1`,
    [id],
  );
  return rows[0] || null;
}

export async function deleteMessage(id) {
  const rows = await sql(`select id from contact_messages where id = $1 limit 1`, [id]);
  if (!rows.length) return null;
  await sql(`delete from contact_messages where id = $1`, [id]);
  return rows[0];
}

export async function countUnread() {
  const rows = await sql(
    `select count(*) as count from contact_messages where status = 'new'`,
  );
  return Number(rows[0]?.count) || 0;
}
