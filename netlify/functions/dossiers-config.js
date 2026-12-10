exports.handler = async () => {
  const url = process.env.DOSSIERS_DEV_URL;
  const key = process.env.DOSSIERS_DEV_PUBLISHABLE_KEY;
  if (!url || !key || !key.startsWith('sb_publishable_')) {
    return { statusCode: 503, body: 'Projet Supabase de développement à configurer.' };
  }
  return { statusCode: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url, key }) };
};
