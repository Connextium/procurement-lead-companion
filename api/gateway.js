import { createWorkspaceApp } from "../server/app.js";

const app = createWorkspaceApp({ serveStatic: false });
// Vercel sets X-Forwarded-For to the client IP.
app.set("trust proxy", 1);

export default app;
