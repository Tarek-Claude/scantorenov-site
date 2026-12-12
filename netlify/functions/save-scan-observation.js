const { createClient } = require('@supabase/supabase-js');
const { normalizeSelection, definitions, scopeNoteType, loadWorkScope } = require('./_work-domains');
const { authorizeAdminRequest } = require('./_admin-session');

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-admin-session, x-admin-secret',
  'Content-Type': 'application/json',
};

function getSupabaseAdmin() {
  return createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_KEY
  );
}

function normalizeText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

exports.handler = async function handler(event) {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers, body: '' };
  }

  if (event.httpMethod !== 'POST') {
    return {
      statusCode: 405,
      headers,
      body: JSON.stringify({ error: 'Method not allowed' }),
    };
  }

  if (!authorizeAdminRequest(event).authorized) {
    return {
      statusCode: 401,
      headers,
      body: JSON.stringify({ error: 'Unauthorized' }),
    };
  }

  let body;
  try {
    body = JSON.parse(event.body || '{}');
  } catch (error) {
    return {
      statusCode: 400,
      headers,
      body: JSON.stringify({ error: 'Corps invalide' }),
    };
  }

  const clientId = normalizeText(body.clientId);
  const selection = normalizeSelection(body.workDomains);
  const savingDomains = Object.prototype.hasOwnProperty.call(body, 'workDomains');
  if (savingDomains && (!selection || definitions.some(({ id }) => selection[id] === null))) {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'Choix des domaines invalide.' }) };
  }
  const summary = normalizeText(body.summary);
  const observations = normalizeText(body.observations);
  const technicalNotes = normalizeText(body.technicalNotes);
  const vigilance = normalizeText(body.vigilance);
  const recommendations = normalizeText(body.recommendations);

  if (!clientId) {
    return {
      statusCode: 400,
      headers,
      body: JSON.stringify({ error: 'clientId requis' }),
    };
  }

  if (!savingDomains && !summary) {
    return {
      statusCode: 400,
      headers,
      body: JSON.stringify({ error: 'Le resume de la visite est requis' }),
    };
  }

  const supabase = getSupabaseAdmin();

  try {
    const { data: client, error: clientError } = await supabase
      .from('clients')
      .select('id')
      .eq('id', clientId)
      .single();

    if (clientError || !client) {
      return {
        statusCode: 404,
        headers,
        body: JSON.stringify({ error: 'Client introuvable' }),
      };
    }

    if (savingDomains) {
      const { error } = await supabase.from('project_notes').insert({
        client_id: clientId,
        type: scopeNoteType,
        summary: 'Domaines retenus après la visite scan',
        internal_notes: JSON.stringify({ workDomains: selection }),
        created_by: 'admin_cockpit',
      });
      if (error) throw error;
      const workScope = await loadWorkScope(supabase, clientId).catch(error => {
        console.warn('[save-scan-observation] Lecture du périmètre après sauvegarde:', error.message);
        return null;
      });
      return { statusCode: 200, headers, body: JSON.stringify({ success: true, workScope }) };
    }

    const payload = {
      client_id: clientId,
      type: 'scan_observation',
      summary,
      internal_notes: JSON.stringify({
        summary,
        observations,
        technicalNotes,
        vigilance,
        recommendations,
        source: 'admin_scan_observation_form',
        savedAt: new Date().toISOString(),
      }),
      created_by: 'admin_cockpit',
    };

    const { data: existingNote, error: existingNoteError } = await supabase
      .from('project_notes')
      .select('id')
      .eq('client_id', clientId)
      .eq('type', 'scan_observation')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existingNoteError && existingNoteError.code !== '42P01' && existingNoteError.code !== 'PGRST205') {
      throw new Error(`Lecture note visite: ${existingNoteError.message}`);
    }

    let result;
    if (existingNote && existingNote.id) {
      result = await supabase
        .from('project_notes')
        .update(payload)
        .eq('id', existingNote.id)
        .select('id,type,summary,internal_notes,created_at')
        .single();
    } else {
      result = await supabase
        .from('project_notes')
        .insert(payload)
        .select('id,type,summary,internal_notes,created_at')
        .single();
    }

    if (result.error || !result.data) {
      throw new Error(result.error ? result.error.message : 'Sauvegarde impossible');
    }

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        success: true,
        note: result.data,
      }),
    };
  } catch (error) {
    console.error('[save-scan-observation] error:', error.message);
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ error: error.message || 'Erreur serveur' }),
    };
  }
};
