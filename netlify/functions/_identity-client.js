const { createClient } = require('@supabase/supabase-js');
const { upsertClientPipeline } = require('./_client-pipeline');
const { enrichClientProgress } = require('./_admin-client-progress');
const { buildPaymentAccessSummary, fetchClientPayments } = require('./_payment-access');

function getSupabaseAdmin() {
  return createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_KEY
  );
}

function normalizeEmail(email) {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

function isUuid(value) {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value.trim());
}

function createResolutionError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function isMissingTableError(error) {
  return error && (error.code === '42P01' || error.code === 'PGRST205');
}

function isMissingColumnError(error) {
  if (!error) return false;
  // Postgres: 42703 undefined_column; PostgREST: PGRST204 schema cache miss
  if (error.code === '42703' || error.code === 'PGRST204') return true;
  const msg = typeof error.message === 'string' ? error.message : '';
  return /column .* does not exist/i.test(msg)
    || /could not find the .* column/i.test(msg);
}

async function fetchClientAppointments(clientId) {
  if (!clientId) return [];

  const { data, error } = await getSupabaseAdmin()
    .from('appointments')
    .select('id,client_id,type,status,scheduled_at,duration_minutes,location,notes,created_at')
    .eq('client_id', clientId)
    .order('scheduled_at', { ascending: true });

  if (error && !isMissingTableError(error)) {
    throw new Error(`Supabase lecture rendez-vous: ${error.message}`);
  }

  return Array.isArray(data) ? data : [];
}

async function fetchPrimaryScan(supabase, clientId) {
  if (!clientId) return null;

  // photos_meta est optionnel : si la migration n'est pas appliquée sur la base,
  // on retente sans ce champ pour ne pas faire échouer tout le chargement du scan.
  const fullFields = 'matterport_model_id, matterport_data, photos_urls, plans_urls, photos_meta';
  const baseFields = 'matterport_model_id, matterport_data, photos_urls, plans_urls';

  async function runPrimaryQuery(fields) {
    return supabase
      .from('scans')
      .select(fields)
      .eq('client_id', clientId)
      .eq('is_primary', true)
      .maybeSingle();
  }

  async function runFallbackQuery(fields) {
    return supabase
      .from('scans')
      .select(fields)
      .eq('client_id', clientId)
      .limit(20);
  }

  let scanFields = fullFields;
  let primary = await runPrimaryQuery(scanFields);
  if (primary.error && isMissingColumnError(primary.error)) {
    console.warn('[identity-client] colonne photos_meta absente — retry sans photos_meta');
    scanFields = baseFields;
    primary = await runPrimaryQuery(scanFields);
  }

  if (primary.error && !isMissingTableError(primary.error)) {
    console.warn(`[identity-client] lecture scan: ${primary.error.message}`);
  }

  if (primary.data) {
    return primary.data;
  }

  // Fallback: certains dossiers historiques n'ont pas is_primary correctement positionné.
  let fallback = await runFallbackQuery(scanFields);
  if (fallback.error && isMissingColumnError(fallback.error) && scanFields === fullFields) {
    scanFields = baseFields;
    fallback = await runFallbackQuery(scanFields);
  }

  if (fallback.error && !isMissingTableError(fallback.error)) {
    console.warn(`[identity-client] lecture scan fallback: ${fallback.error.message}`);
    return null;
  }

  const fallbackRows = fallback.data;
  if (!Array.isArray(fallbackRows) || fallbackRows.length === 0) {
    return null;
  }

  const withPhotos = fallbackRows.find((row) => Array.isArray(row.photos_urls) && row.photos_urls.length > 0);
  if (withPhotos) {
    console.log(`[identity-client] fallback scan with photos for client=${clientId}`);
    return withPhotos;
  }

  const withMatterport = fallbackRows.find((row) => !!row.matterport_data);
  if (withMatterport) {
    console.log(`[identity-client] fallback scan with matterport for client=${clientId}`);
    return withMatterport;
  }

  return fallbackRows[0] || null;
}

async function attachClientProgress(client) {
  if (!client || typeof client !== 'object') {
    return { client, appointments: [], payments: [] };
  }

  const supabase = getSupabaseAdmin();
  const [appointmentResult, paymentResult, scanResult, summaryResult] = await Promise.allSettled([
    fetchClientAppointments(client.id),
    fetchClientPayments(supabase, client.id),
    fetchPrimaryScan(supabase, client.id),
    supabase.from('project_notes').select('id').eq('client_id', client.id)
      .eq('type', 'phone_summary').not('summary', 'is', null).neq('summary', '').limit(1),
  ]);
  if (appointmentResult.status === 'rejected') {
    console.error('[identity-client] lecture rendez-vous indisponible:', appointmentResult.reason.message);
  }
  if (paymentResult.status === 'rejected') {
    console.error('[identity-client] lecture paiements indisponible:', paymentResult.reason.message);
  }
  if (scanResult.status === 'rejected') {
    console.error('[identity-client] lecture scan indisponible:', scanResult.reason.message);
  }
  const appointments = appointmentResult.status === 'fulfilled' ? appointmentResult.value : [];
  const payments = paymentResult.status === 'fulfilled' ? paymentResult.value : [];
  const scan = scanResult.status === 'fulfilled' ? scanResult.value : null;
  const paymentAccess = buildPaymentAccessSummary(payments, client);

  // Merge scan fields: scan data takes priority over client columns (v3: matterport_model_id moved to scans)
  const merged = {
    ...client,
    payment_access: paymentAccess,
    virtual_tour_unlocked: paymentAccess.virtualTourUnlocked,
  };
  if (scan) {
    if (scan.matterport_model_id) merged.matterport_model_id = scan.matterport_model_id;
    if (scan.matterport_data) merged.matterport_data = merged.matterport_data || scan.matterport_data;
    if (scan.photos_urls) merged.photos_urls = scan.photos_urls;
    if (scan.plans_urls) merged.plans_urls = scan.plans_urls;
    if (scan.matterport_data?.csv_file_url) merged.property_report_csv_url = scan.matterport_data.csv_file_url;
    if (Array.isArray(scan.photos_meta) && scan.photos_meta.length) merged.photos_meta = scan.photos_meta;
  }

  return {
    client: enrichClientProgress(merged, appointments, payments,
      summaryResult.status === 'fulfilled' && Boolean(summaryResult.value.data?.length)),
    appointments,
    payments,
  };
}

async function findClientByRequestedId(requestedClientId) {
  if (!isUuid(requestedClientId)) {
    return null;
  }

  const { data, error } = await getSupabaseAdmin()
    .from('clients')
    .select('*')
    .eq('id', requestedClientId)
    .maybeSingle();

  if (error) {
    throw new Error(`Supabase lecture clientId: ${error.message}`);
  }

  return data || null;
}

async function findExactClientByEmail(normalizedEmail) {
  const { data, error } = await getSupabaseAdmin()
    .from('clients')
    .select('*')
    .eq('email', normalizedEmail)
    .maybeSingle();

  if (error) {
    throw new Error(`Supabase lecture email exact: ${error.message}`);
  }

  return data || null;
}

async function findClientsByEmailFallback(normalizedEmail) {
  const { data, error } = await getSupabaseAdmin()
    .from('clients')
    .select('*')
    .ilike('email', normalizedEmail)
    .order('updated_at', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(5);

  if (error) {
    throw new Error(`Supabase lecture email: ${error.message}`);
  }

  return Array.isArray(data) ? data : [];
}

function pickBestEmailCandidate(candidates, normalizedEmail) {
  if (!candidates.length) return null;

  for (let i = 0; i < candidates.length; i += 1) {
    if (normalizeEmail(candidates[i].email) === normalizedEmail) {
      return candidates[i];
    }
  }

  return null;
}

async function resolveIdentityClient(options = {}) {
  const {
    context,
    requestedClientId = null,
    createIfMissing = false
  } = options;

  const identityUser = context && context.clientContext ? context.clientContext.user : null;
  if (!identityUser) {
    throw createResolutionError(401, 'Unauthorized');
  }

  const normalizedEmail = normalizeEmail(identityUser.email);
  if (!normalizedEmail) {
    throw createResolutionError(400, 'Email manquant');
  }

  const requestedClient = await findClientByRequestedId(requestedClientId);
  if (requestedClient && normalizeEmail(requestedClient.email) === normalizedEmail) {
    const progress = await attachClientProgress(requestedClient);
    return {
      client: progress.client,
      appointments: progress.appointments,
      payments: progress.payments,
      identityUser,
      normalizedEmail,
      matchedBy: 'requested_id',
      requestedClientIdMismatch: false
    };
  }

  let resolvedClient = await findExactClientByEmail(normalizedEmail);

  if (!resolvedClient) {
    const emailCandidates = await findClientsByEmailFallback(normalizedEmail);
    resolvedClient = pickBestEmailCandidate(emailCandidates, normalizedEmail);
  }

  if (!resolvedClient && createIfMissing) {
    const result = await upsertClientPipeline({
      email: normalizedEmail,
      status: 'identity_created',
      strict: true
    });
    resolvedClient = result && result.data ? result.data : null;
  }

  if (!resolvedClient) {
    throw createResolutionError(404, 'Client introuvable');
  }

  const progress = await attachClientProgress(resolvedClient);

  const requestedClientIdMismatch = !!(
    requestedClientId &&
    (!requestedClient || resolvedClient.id !== requestedClientId)
  );

  if (requestedClientIdMismatch) {
    console.warn(
      `[identity-client] clientId mismatch ignored: requested=${requestedClientId} resolved=${resolvedClient.id} email=${normalizedEmail}`
    );
  }

  return {
    client: progress.client,
    appointments: progress.appointments,
    payments: progress.payments,
    identityUser,
    normalizedEmail,
    matchedBy: 'identity_email',
    requestedClientIdMismatch
  };
}

async function getVerifiedContext(event, context) {
  if (context?.clientContext?.user) return context;
  const token = event.headers?.['x-scantorenov-session'];
  if (!token) return context;
  const response = await fetch('https://scantorenov.com/.netlify/identity/user', {
    headers: { Authorization: 'Bearer ' + token },
    redirect: 'error',
    signal: AbortSignal.timeout(6000)
  });
  if (!response.ok) throw createResolutionError(response.status === 401 || response.status === 403 ? 401 : 503, 'Vérification de la session indisponible');
  const user = await response.json();
  if (!user.id || !user.email || !user.confirmed_at) throw createResolutionError(401, 'Session non confirmée');
  return { ...context, clientContext: { ...context?.clientContext, user } };
}

module.exports = {
  getVerifiedContext,
  normalizeEmail,
  resolveIdentityClient
};
