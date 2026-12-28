console.error(
    'Release migrations are blocked pending target schema comparison, backup verification and deployment approval. ' +
    'See docs/engineering/DATABASE_MIGRATIONS.md.'
);
process.exitCode = 1;
