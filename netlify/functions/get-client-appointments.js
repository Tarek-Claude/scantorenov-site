const { createClient } = require('@supabase/supabase-js');
const { resolveIdentityClient, getVerifiedContext } = require('./_identity-client');

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Scantorenov-Session',
  'Content-Type': 'application/json',
};

function shouldExposeToClient(appointment) {
  if (!appointment || typeof appointment !== 'object') {
    return false;
  }

  if (appointment.type !== 'scan_3d') {
    return true;
  }

  return ['confirmed', 'completed'].includes(appointment.status);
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
    const resolution = await resolveIdentityClient({
      context,
      createIfMissing: false
    });

    const supabase = createClient(
      process.env.SUPABASE_URL,
      process.env.SUPABASE_SERVICE_KEY
    );

    const { data, error } = await supabase
      .from('appointments')
      .select('*')
      .eq('client_id', resolution.client.id)
      .order('scheduled_at', { ascending: true });

    if (error) {
      throw new Error(`Lecture rendez-vous: ${error.message}`);
    }

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        success: true,
        clientId: resolution.client.id,
        appointments: (data || []).filter(shouldExposeToClient),
      }),
    };
  } catch (error) {
    const statusCode = error && error.statusCode ? error.statusCode : 500;
    console.error('get-client-appointments error:', error);
    return {
      statusCode,
      headers,
      body: JSON.stringify({ error: error && error.message ? error.message : 'Erreur serveur' }),
    };
  }
};
