const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.join(__dirname, "data");
const DB_FILE = path.join(DATA_DIR, "db.json");
const PUBLIC_DIR = path.join(__dirname, "public");
const SECRET = process.env.APP_SECRET || "dev-secret-change-me";

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8"
};

function uid(prefix = "id") {
  return `${prefix}_${crypto.randomBytes(9).toString("hex")}`;
}

function now() {
  return new Date().toISOString();
}

function ensureDb() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DB_FILE)) {
    const demoPassword = hashPassword("password123");
    const userA = {
      id: uid("usr"),
      name: "Avery Stone",
      email: "avery@example.com",
      password: demoPassword,
      avatar: "AS",
      createdAt: now()
    };
    const userB = {
      id: uid("usr"),
      name: "Maya Chen",
      email: "maya@example.com",
      password: demoPassword,
      avatar: "MC",
      createdAt: now()
    };
    const projectId = uid("prj");
    const taskOne = uid("tsk");
    const taskTwo = uid("tsk");
    const db = {
      users: [userA, userB],
      projects: [
        {
          id: projectId,
          name: "Product Launch",
          description: "Coordinate launch tasks across design, engineering, and go-to-market.",
          ownerId: userA.id,
          memberIds: [userA.id, userB.id],
          columns: ["Backlog", "In Progress", "Review", "Done"],
          createdAt: now()
        }
      ],
      tasks: [
        {
          id: taskOne,
          projectId,
          title: "Finalize pricing page copy",
          description: "Tighten messaging, add final screenshots, and prepare review notes.",
          column: "In Progress",
          assigneeId: userB.id,
          priority: "High",
          dueDate: "",
          createdBy: userA.id,
          createdAt: now(),
          updatedAt: now()
        },
        {
          id: taskTwo,
          projectId,
          title: "QA onboarding checklist",
          description: "Run through signup, invite, task assignment, and notification flows.",
          column: "Backlog",
          assigneeId: userA.id,
          priority: "Medium",
          dueDate: "",
          createdBy: userB.id,
          createdAt: now(),
          updatedAt: now()
        }
      ],
      comments: [
        {
          id: uid("cmt"),
          taskId: taskOne,
          userId: userA.id,
          body: "I added the positioning doc. Please check the enterprise paragraph.",
          createdAt: now()
        }
      ],
      notifications: []
    };
    writeDb(db);
  }
}

function readDb() {
  ensureDb();
  return JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
}

function writeDb(db) {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}

function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    avatar: user.avatar,
    createdAt: user.createdAt
  };
}

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.pbkdf2Sync(password, salt, 100000, 32, "sha256").toString("hex");
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, hash] = stored.split(":");
  const candidate = hashPassword(password, salt).split(":")[1];
  return crypto.timingSafeEqual(Buffer.from(hash), Buffer.from(candidate));
}

function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", SECRET).update(body).digest("base64url");
  return `${body}.${sig}`;
}

function verify(token) {
  if (!token || !token.includes(".")) return null;
  const [body, sig] = token.split(".");
  const expected = crypto.createHmac("sha256", SECRET).update(body).digest("base64url");
  if (sig.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  if (payload.exp && payload.exp < Date.now()) return null;
  return payload;
}

function parseCookies(header = "") {
  return Object.fromEntries(
    header.split(";").filter(Boolean).map((part) => {
      const [key, ...value] = part.trim().split("=");
      return [key, decodeURIComponent(value.join("="))];
    })
  );
}

function send(res, status, body, headers = {}) {
  const payload = typeof body === "string" ? body : JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": typeof body === "string" ? "text/plain; charset=utf-8" : "application/json; charset=utf-8",
    ...headers
  });
  res.end(payload);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 1_000_000) req.destroy();
    });
    req.on("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (error) {
        reject(error);
      }
    });
  });
}

function currentUser(req, db) {
  const auth = req.headers.authorization || "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  const token = bearer || parseCookies(req.headers.cookie).token;
  const payload = verify(token);
  return payload ? db.users.find((user) => user.id === payload.userId) : null;
}

function projectPayload(db, projectId) {
  const project = db.projects.find((item) => item.id === projectId);
  if (!project) return null;
  return {
    project,
    members: project.memberIds.map((id) => publicUser(db.users.find((user) => user.id === id))).filter(Boolean),
    tasks: db.tasks.filter((task) => task.projectId === projectId),
    comments: db.comments.filter((comment) => db.tasks.some((task) => task.projectId === projectId && task.id === comment.taskId)),
    notifications: db.notifications
  };
}

function requireProjectMember(db, user, projectId) {
  const project = db.projects.find((item) => item.id === projectId);
  return project && project.memberIds.includes(user.id) ? project : null;
}

function addNotification(db, projectId, actorId, recipientIds, message, taskId = null) {
  const created = [];
  recipientIds.filter((id) => id !== actorId).forEach((userId) => {
    const notification = {
      id: uid("ntf"),
      userId,
      projectId,
      taskId,
      message,
      read: false,
      createdAt: now()
    };
    db.notifications.unshift(notification);
    created.push(notification);
  });
  return created;
}

const sockets = new Set();

function broadcast(projectId, event, payload) {
  const message = JSON.stringify({ event, projectId, payload });
  for (const client of sockets) {
    if (client.projectIds.has(projectId) || event === "notification") {
      client.writeFrame(message);
    }
  }
}

async function handleApi(req, res) {
  const db = readDb();
  const user = currentUser(req, db);
  const url = new URL(req.url, `http://${req.headers.host}`);
  const parts = url.pathname.split("/").filter(Boolean);

  try {
    if (req.method === "POST" && url.pathname === "/api/auth/register") {
      const body = await readBody(req);
      const email = String(body.email || "").trim().toLowerCase();
      const name = String(body.name || "").trim();
      const password = String(body.password || "");
      if (!name || !email || password.length < 6) return send(res, 400, { error: "Name, email, and a 6 character password are required." });
      if (db.users.some((item) => item.email === email)) return send(res, 409, { error: "Email is already registered." });
      const created = {
        id: uid("usr"),
        name,
        email,
        password: hashPassword(password),
        avatar: name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase(),
        createdAt: now()
      };
      db.users.push(created);
      writeDb(db);
      const token = sign({ userId: created.id, exp: Date.now() + 1000 * 60 * 60 * 24 * 7 });
      return send(res, 201, { token, user: publicUser(created) });
    }

    if (req.method === "POST" && url.pathname === "/api/auth/login") {
      const body = await readBody(req);
      const email = String(body.email || "").trim().toLowerCase();
      const found = db.users.find((item) => item.email === email);
      if (!found || !verifyPassword(String(body.password || ""), found.password)) return send(res, 401, { error: "Invalid email or password." });
      const token = sign({ userId: found.id, exp: Date.now() + 1000 * 60 * 60 * 24 * 7 });
      return send(res, 200, { token, user: publicUser(found) });
    }

    if (!user) return send(res, 401, { error: "Authentication required." });

    if (req.method === "GET" && url.pathname === "/api/me") {
      return send(res, 200, { user: publicUser(user) });
    }

    if (req.method === "GET" && url.pathname === "/api/users") {
      return send(res, 200, { users: db.users.map(publicUser) });
    }

    if (req.method === "GET" && url.pathname === "/api/projects") {
      const projects = db.projects.filter((project) => project.memberIds.includes(user.id));
      return send(res, 200, { projects });
    }

    if (req.method === "POST" && url.pathname === "/api/projects") {
      const body = await readBody(req);
      const name = String(body.name || "").trim();
      if (!name) return send(res, 400, { error: "Project name is required." });
      const memberIds = Array.from(new Set([user.id, ...(body.memberIds || [])])).filter((id) => db.users.some((item) => item.id === id));
      const project = {
        id: uid("prj"),
        name,
        description: String(body.description || "").trim(),
        ownerId: user.id,
        memberIds,
        columns: ["Backlog", "In Progress", "Review", "Done"],
        createdAt: now()
      };
      db.projects.push(project);
      writeDb(db);
      addNotification(db, project.id, user.id, memberIds, `${user.name} added you to ${project.name}.`);
      writeDb(db);
      broadcast(project.id, "project:created", projectPayload(db, project.id));
      return send(res, 201, { project });
    }

    if (req.method === "GET" && parts[1] === "projects" && parts[2]) {
      const project = requireProjectMember(db, user, parts[2]);
      if (!project) return send(res, 404, { error: "Project not found." });
      return send(res, 200, projectPayload(db, project.id));
    }

    if (req.method === "POST" && parts[1] === "projects" && parts[2] && parts[3] === "members") {
      const project = requireProjectMember(db, user, parts[2]);
      if (!project) return send(res, 404, { error: "Project not found." });
      const body = await readBody(req);
      const added = (body.memberIds || []).filter((id) => db.users.some((item) => item.id === id) && !project.memberIds.includes(id));
      project.memberIds.push(...added);
      const notes = addNotification(db, project.id, user.id, added, `${user.name} added you to ${project.name}.`);
      writeDb(db);
      broadcast(project.id, "project:updated", projectPayload(db, project.id));
      notes.forEach((note) => broadcast(project.id, "notification", note));
      return send(res, 200, { project });
    }

    if (req.method === "POST" && parts[1] === "projects" && parts[2] && parts[3] === "tasks") {
      const project = requireProjectMember(db, user, parts[2]);
      if (!project) return send(res, 404, { error: "Project not found." });
      const body = await readBody(req);
      const title = String(body.title || "").trim();
      if (!title) return send(res, 400, { error: "Task title is required." });
      const task = {
        id: uid("tsk"),
        projectId: project.id,
        title,
        description: String(body.description || "").trim(),
        column: project.columns.includes(body.column) ? body.column : project.columns[0],
        assigneeId: project.memberIds.includes(body.assigneeId) ? body.assigneeId : "",
        priority: ["Low", "Medium", "High", "Urgent"].includes(body.priority) ? body.priority : "Medium",
        dueDate: String(body.dueDate || ""),
        createdBy: user.id,
        createdAt: now(),
        updatedAt: now()
      };
      db.tasks.push(task);
      if (task.assigneeId) addNotification(db, project.id, user.id, [task.assigneeId], `${user.name} assigned you "${task.title}".`, task.id);
      writeDb(db);
      broadcast(project.id, "task:created", projectPayload(db, project.id));
      return send(res, 201, { task });
    }

    if (req.method === "PATCH" && parts[1] === "tasks" && parts[2]) {
      const task = db.tasks.find((item) => item.id === parts[2]);
      if (!task || !requireProjectMember(db, user, task.projectId)) return send(res, 404, { error: "Task not found." });
      const project = db.projects.find((item) => item.id === task.projectId);
      const body = await readBody(req);
      const previousAssignee = task.assigneeId;
      ["title", "description", "dueDate"].forEach((key) => {
        if (body[key] !== undefined) task[key] = String(body[key]).trim();
      });
      if (body.column && project.columns.includes(body.column)) task.column = body.column;
      if (body.assigneeId !== undefined) task.assigneeId = project.memberIds.includes(body.assigneeId) ? body.assigneeId : "";
      if (["Low", "Medium", "High", "Urgent"].includes(body.priority)) task.priority = body.priority;
      task.updatedAt = now();
      if (task.assigneeId && task.assigneeId !== previousAssignee) {
        addNotification(db, project.id, user.id, [task.assigneeId], `${user.name} assigned you "${task.title}".`, task.id);
      }
      writeDb(db);
      broadcast(project.id, "task:updated", projectPayload(db, project.id));
      return send(res, 200, { task });
    }

    if (req.method === "DELETE" && parts[1] === "tasks" && parts[2]) {
      const task = db.tasks.find((item) => item.id === parts[2]);
      if (!task || !requireProjectMember(db, user, task.projectId)) return send(res, 404, { error: "Task not found." });
      db.tasks = db.tasks.filter((item) => item.id !== task.id);
      db.comments = db.comments.filter((item) => item.taskId !== task.id);
      writeDb(db);
      broadcast(task.projectId, "task:deleted", projectPayload(db, task.projectId));
      return send(res, 200, { ok: true });
    }

    if (req.method === "POST" && parts[1] === "tasks" && parts[2] && parts[3] === "comments") {
      const task = db.tasks.find((item) => item.id === parts[2]);
      if (!task || !requireProjectMember(db, user, task.projectId)) return send(res, 404, { error: "Task not found." });
      const body = await readBody(req);
      const text = String(body.body || "").trim();
      if (!text) return send(res, 400, { error: "Comment cannot be empty." });
      const comment = {
        id: uid("cmt"),
        taskId: task.id,
        userId: user.id,
        body: text,
        createdAt: now()
      };
      db.comments.push(comment);
      const project = db.projects.find((item) => item.id === task.projectId);
      const recipients = Array.from(new Set([task.createdBy, task.assigneeId, ...project.memberIds])).filter(Boolean);
      addNotification(db, project.id, user.id, recipients, `${user.name} commented on "${task.title}".`, task.id);
      writeDb(db);
      broadcast(project.id, "comment:created", projectPayload(db, project.id));
      return send(res, 201, { comment });
    }

    if (req.method === "PATCH" && url.pathname === "/api/notifications/read") {
      db.notifications.filter((item) => item.userId === user.id).forEach((item) => {
        item.read = true;
      });
      writeDb(db);
      return send(res, 200, { ok: true });
    }

    return send(res, 404, { error: "Not found." });
  } catch (error) {
    console.error(error);
    return send(res, 500, { error: "Server error." });
  }
}

function serveStatic(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const requested = url.pathname === "/" ? "/index.html" : url.pathname;
  const resolved = path.normalize(path.join(PUBLIC_DIR, requested));
  if (!resolved.startsWith(PUBLIC_DIR)) return send(res, 403, "Forbidden");
  fs.readFile(resolved, (error, content) => {
    if (error) {
      fs.readFile(path.join(PUBLIC_DIR, "index.html"), (fallbackError, fallback) => {
        if (fallbackError) return send(res, 404, "Not found");
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(fallback);
      });
      return;
    }
    res.writeHead(200, { "Content-Type": mimeTypes[path.extname(resolved)] || "application/octet-stream" });
    res.end(content);
  });
}

function encodeWsFrame(text) {
  const payload = Buffer.from(text);
  const header = payload.length < 126 ? Buffer.from([129, payload.length]) : Buffer.from([129, 126, payload.length >> 8, payload.length & 255]);
  return Buffer.concat([header, payload]);
}

function decodeWsFrame(buffer) {
  const length = buffer[1] & 127;
  const offset = length === 126 ? 4 : 2;
  const mask = buffer.slice(offset, offset + 4);
  const data = buffer.slice(offset + 4, offset + 4 + length);
  return Buffer.from(data.map((byte, index) => byte ^ mask[index % 4])).toString("utf8");
}

function handleUpgrade(req, socket) {
  const key = req.headers["sec-websocket-key"];
  if (!key) return socket.destroy();
  const accept = crypto.createHash("sha1").update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
  socket.write([
    "HTTP/1.1 101 Switching Protocols",
    "Upgrade: websocket",
    "Connection: Upgrade",
    `Sec-WebSocket-Accept: ${accept}`,
    "",
    ""
  ].join("\r\n"));

  socket.projectIds = new Set();
  socket.writeFrame = (message) => socket.write(encodeWsFrame(message));
  sockets.add(socket);

  socket.on("data", (buffer) => {
    try {
      const message = JSON.parse(decodeWsFrame(buffer));
      if (message.type === "subscribe" && Array.isArray(message.projectIds)) {
        socket.projectIds = new Set(message.projectIds);
      }
    } catch {
      socket.destroy();
    }
  });
  socket.on("close", () => sockets.delete(socket));
  socket.on("end", () => sockets.delete(socket));
}

const server = http.createServer((req, res) => {
  if (req.url.startsWith("/api/")) return handleApi(req, res);
  return serveStatic(req, res);
});

server.on("upgrade", handleUpgrade);

ensureDb();

if (process.argv.includes("--seed")) {
  if (fs.existsSync(DB_FILE)) fs.unlinkSync(DB_FILE);
  ensureDb();
  console.log(`Seeded ${DB_FILE}`);
} else {
  server.listen(PORT, () => {
    console.log(`Collab Board is running at http://localhost:${PORT}`);
    console.log("Demo users: avery@example.com / password123, maya@example.com / password123");
  });
}
