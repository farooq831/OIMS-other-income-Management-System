// Append-only audit trail. Pass the transaction (trx) when the change itself runs in one, so the
// audit row is saved together with the change or not at all.
export async function audit(db, { req, actor, action, entityType, entityId, campusId, before, after, details }) {
  const user = actor ?? req?.user;
  await db('audit_log').insert({
    actor_user_id: user?.id ?? null,
    actor_username: user?.username ?? null,
    campus_id: campusId ?? user?.campusId ?? null,
    action,
    entity_type: entityType ?? null,
    entity_id: entityId == null ? null : String(entityId),
    before: before === undefined ? null : JSON.stringify(before),
    after: after === undefined ? null : JSON.stringify(after),
    details: details === undefined ? null : JSON.stringify(details),
    ip: req?.ip ?? null,
  });
}
