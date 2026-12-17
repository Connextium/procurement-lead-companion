import { createPrototypeApp } from "./app.js";

const port = Number(process.env.PERSISTENCE_PORT ?? 3201);
if (!Number.isInteger(port) || port < 1024 || port > 65535)
  throw Error("Choose a local prototype port.");
createPrototypeApp().listen(port, "127.0.0.1", () => {
  console.log(
    `Private persistence prototype listening on http://127.0.0.1:${port}`,
  );
});
