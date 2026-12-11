window.scantoMatterportVisit = function (modelId, value) {
    const input = String(value || '').trim();
    const iframe = input.match(/<iframe\b[^>]*?\s+src\s*=\s*(["'])(.*?)\1/i);
    try {
        const url = new URL((iframe ? iframe[2] : input).replace(/&amp;/gi, '&'));
        if (url.protocol === 'https:' && url.host === 'my.matterport.com' &&
            !url.username && !url.password && /^\/show\/?$/.test(url.pathname) &&
            /^[A-Za-z0-9]+$/.test(url.searchParams.get('m') || '')) return url.href;
    } catch {
        // Un champ vide ou incomplet peut être remplacé par l'identifiant du modèle.
    }
    const id = String(modelId || '').trim();
    return /^[A-Za-z0-9]+$/.test(id) ? 'https://my.matterport.com/show/?m=' + id : '';
};