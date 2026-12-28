export function getDemoSeedConfig(env) {
    if (env.CI || !['development', 'test'].includes(env.NODE_ENV)) {
        throw new Error('Demo seeding requires a local development or test process outside CI.');
    }
    if (env.MONEYMIND_ALLOW_DEMO_SEED !== '1') {
        throw new Error('Demo seeding requires explicit authorization.');
    }

    let target;
    try {
        target = new URL(env.MONEYMIND_DEMO_DATABASE_URL);
    } catch {
        throw new Error('A dedicated demo database URL is required.');
    }
    if (
        target.protocol !== 'postgresql:' ||
        target.hostname !== '127.0.0.1' ||
        !target.port ||
        target.username !== 'moneymind_demo' ||
        !target.password ||
        target.pathname !== '/moneymind_demo' ||
        target.href.includes('?') ||
        target.href.includes('#')
    ) {
        throw new Error('Demo seeding requires the dedicated loopback demo database and role.');
    }

    if (!env.MONEYMIND_DEMO_PASSWORD || env.MONEYMIND_DEMO_PASSWORD.length < 12) {
        throw new Error('A demo account password of at least 12 characters is required.');
    }
    return { url: target.href, password: env.MONEYMIND_DEMO_PASSWORD };
}
