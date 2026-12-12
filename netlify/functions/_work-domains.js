const work = require('../../js/work-domains');

const noteType = id => 'work_brief_' + id;

async function latestNote(supabase, clientId, type) {
  const { data, error } = await supabase.from('project_notes')
    .select('internal_notes').eq('client_id', clientId).eq('type', type)
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  return work.notePayload(data);
}

const scopeNoteType = 'scan_work_scope';

async function loadWorkScope(supabase, clientId) {
  const saved = await latestNote(supabase, clientId, scopeNoteType);
  const selection = work.normalizeSelection(saved.workDomains);
  const responses = await Promise.all(work.active(selection).map(async domain => {
    const brief = await latestNote(supabase, clientId, noteType(domain.id));
    return [domain.id, work.normalizeAnswers(domain, brief.answers)];
  }));
  return { selection, answers: Object.fromEntries(responses) };
}

module.exports = { ...work, noteType, scopeNoteType, loadWorkScope };
