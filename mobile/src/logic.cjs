const isFree = t => Boolean(t && t.deleted === false && t.entry_fee != null && t.prize != null && Number(t.entry_fee) === 0 && Number(t.prize) === 0);
const level = xp => Math.floor(Math.max(0, Number(xp) || 0) / 250) + 1;
const accountSummary = user => {
  const m = user.user_metadata || {};
  const email = String(user.email || '');
  const [name, domain] = email.split('@');
  return { id: user.id, name: m.display_name || m.full_name || m.name || name || 'Player', hint: domain ? name.slice(0, 2) + '•••@' + domain : '', avatar: m.photo || m.avatar_url || m.picture || '', provider: user.app_metadata?.provider || 'email' };
};
const remember = (accounts, account) => [account, ...accounts.filter(a => a.id !== account.id)].slice(0, 8);
const publicPlayers = rows => [...(rows || [])].filter(p=>!p.private).sort((a,b)=>Number(b.followers||0)-Number(a.followers||0));
const allowedNotice = (notice, entries, tournaments) => {
  if (['follow','squad_join','squad_leave'].includes(notice.kind)) return true;
  if (['registration','result'].includes(notice.kind)) return entries.some(e=>e.id===notice.action_ref && isFree(e.tournaments));
  if (['room','tournament','match_reminder','reminder','new_tournament'].includes(notice.kind)) return tournaments.some(t=>t.id===notice.action_ref && isFree(t));
  // Unstructured broadcasts may refer to paid events; conservative until moderated.
  return false;
};
const validUid = s => /^\d{1,24}$/.test(String(s||''));
module.exports = {isFree,level,accountSummary,remember,publicPlayers,allowedNotice,validUid};
