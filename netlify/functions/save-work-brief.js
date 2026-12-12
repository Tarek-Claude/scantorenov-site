const { createClient } = require('@supabase/supabase-js');
const { getVerifiedContext, resolveIdentityClient } = require('./_identity-client');
const { definitions, normalizeAnswers, loadWorkScope, noteType } = require('./_work-domains');

const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
const reply = (statusCode, data) => ({ statusCode, headers, body: JSON.stringify(data) });

exports.handler = async (event, context) => {
  if (event.httpMethod !== 'POST') return reply(405, { error: 'Méthode non autorisée.' });
  let body;
  try {
    body = JSON.parse(event.body || '{}');
  } catch {
    return reply(400, { error: 'Données invalides.' });
  }
  const domain = definitions.find(item => item.id === body?.domain);
  if (!domain || !body.answers || typeof body.answers !== 'object') {
    return reply(400, { error: 'Rubrique ou réponses invalides.' });
  }

  try {
    const verified = await getVerifiedContext(event, context);
    const { client } = await resolveIdentityClient({ context: verified, requestedClientId: body.clientId });
    if (client.id !== body.clientId) return reply(403, { error: 'Dossier non autorisé.' });
    const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
    const scope = await loadWorkScope(supabase, client.id);
    if (scope.selection?.[domain.id] !== true) {
      return reply(403, { error: 'Cette rubrique ne fait pas partie du périmètre actuel.' });
    }
    const answers = normalizeAnswers(domain, body.answers);
    const { error } = await supabase.from('project_notes').insert({
      client_id: client.id,
      type: noteType(domain.id),
      summary: domain.label,
      internal_notes: JSON.stringify({ answers }),
      created_by: 'client_portal'
    });
    if (error) throw error;
    return reply(200, { answers });
  } catch (error) {
    console.warn('[save-work-brief]', error.message);
    return reply(error.statusCode || 500, { error: 'Impossible d’enregistrer cette rubrique.' });
  }
};
