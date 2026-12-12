const { createClient } = require('@supabase/supabase-js');
const { resolveIdentityClient, getVerifiedContext } = require('./_identity-client');
const { loadWorkScope } = require('./_work-domains');
const { derivePortalPhase } = require('./_admin-client-progress');
const { normalizeClientStatus } = require('./_cockpit-config');

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Content-Type': 'application/json',
};

async function findStoredPropertyReportCsv(client, phase) {
  if (phase < 5 || !(client.virtual_tour_unlocked || client.marcel_enabled === true)) return null;

  // Les anciens imports ont parfois laissé le fichier dans Storage sans lien dans le scan.
  // Le dossier est celui du client résolu par la session, jamais une valeur de la requête.
  const email = client.email;
  if (typeof email !== 'string' || !/^[^\s@/\\]+@[a-z0-9.-]+$/i.test(email)) return null;
  const folder = email.replace('@', '_at_');
  try {
    const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
    const bucket = supabase.storage.from('plans');
    const { data, error } = await bucket.list(folder, { search: 'csv_', limit: 100 });
    if (error) throw error;
    if (!Array.isArray(data) || data.length === 100) return null;
    const files = data.filter(file => file.id && /^csv_[^/\\]+\.csv$/i.test(file.name));
    // Plusieurs exports peuvent correspondre à des scans différents.
    if (files.length !== 1) return null;
    return bucket.getPublicUrl(folder + '/' + files[0].name).data.publicUrl;
  } catch (error) {
    console.warn('[resolve-client] Recherche du CSV historique indisponible:', error.message);
    return null;
  }
}

exports.handler = async (event, context) => {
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

  try {
    context = await getVerifiedContext(event, context);
  } catch (error) {
    return { statusCode: error.statusCode || 503, headers, body: JSON.stringify({ error: 'Impossible de vérifier la session' }) };
  }

  try {
    const resolution = await resolveIdentityClient({
      context,
      createIfMissing: true
    });
    const enrichedClient = resolution.client;
    const resolvedStatus = normalizeClientStatus(
      enrichedClient.status || resolution.client.status || 'identity_created'
    ) || 'identity_created';
    const resolvedPhase = derivePortalPhase(enrichedClient, resolvedStatus);
    const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
    const [csvUrl, workScope] = await Promise.all([
      enrichedClient.property_report_csv_url || enrichedClient.matterport_data?.csv_file_url
        || findStoredPropertyReportCsv(enrichedClient, resolvedPhase),
      loadWorkScope(supabase, enrichedClient.id).catch(error => {
        console.warn('[resolve-client] Périmètre des travaux indisponible:', error.message);
        return null;
      })
    ]);
    const client = {
      ...enrichedClient,
      property_report_csv_url: csvUrl,
      workScope,
      phase: resolvedPhase,
      portal_phase: resolvedPhase,
      recorded_phase: resolution.client && resolution.client.phase !== undefined
        ? resolution.client.phase
        : null,
      status: resolvedStatus,
    };

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        ...client,
        clientId: client.id,
        nom: client.nom || client.prenom || resolution.normalizedEmail,
        status: resolvedStatus,
      }),
    };
  } catch (error) {
    const statusCode = error && error.statusCode ? error.statusCode : 500;
    console.error('resolve-client error:', error);
    return {
      statusCode,
      headers,
      body: JSON.stringify({ error: error && error.message ? error.message : 'Erreur serveur' }),
    };
  }
};
