// Preloaded with --require so that no test reaches Discord.
global.fetch = async (url, init) => {
  process.stdout.write(`\nREQUEST ${JSON.stringify({ url, headers: init.headers })}\n`);
  process.exit(0);
};
