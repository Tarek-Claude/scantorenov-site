const work = require('../../js/work-domains');

const noteType = id => 'work_brief_' + id;

async function latestNote(supabase, clientId, type) {
  const { data, error } = await supabase.from('project_notes')
    .select('internal_notes').eq('client_id', clientId).eq('type', type)
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  return work.notePayload(data);
}

async function loadWorkScope(supabase, clientId, phoneNote) {
  const phone = phoneNote !== undefined
    ? work.notePayload(phoneNote) : await latestNote(supabase, clientId, 'phone_summary');
  const selection = work.normalizeSelection(phone.workDomains);
  const responses = await Promise.all(work.active(selection).map(async domain => {
    const brief = await latestNote(supabase, clientId, noteType(domain.id));
    return [domain.id, work.normalizeAnswers(domain, brief.answers)];
  }));
  return { selection, answers: Object.fromEntries(responses) };
}

module.exports = { ...work, noteType, loadWorkScope };
