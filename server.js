const { createApp } = require('./src/app');

const PORT = Number(process.env.PORT) || 3004;
const { app } = createApp();

app.listen(PORT, () => {
  console.log(`MEDIDROP running at http://localhost:${PORT}`);
});
