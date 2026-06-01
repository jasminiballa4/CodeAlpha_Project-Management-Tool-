const app = document.querySelector("#app");
const modal = document.querySelector("#modal");

const state = {
  token: localStorage.getItem("token") || "",
  user: null,
  users: [],
  projects: [],
  activeProjectId: localStorage.getItem("activeProjectId") || "",
  projectData: null,
  ws: null
};

const columns = ["Backlog", "In Progress", "Review", "Done"];

function initials(name) {
  return String(name || "?").split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
}

function escapeHtml(value) {
  return String(value || "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;"
  }[char]));
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}),
      ...(options.headers || {})
    }
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Request failed.");
  return data;
}

function toast(message) {
  const node = document.createElement("div");
  node.className = "toast";
  node.textContent = message;
  document.body.appendChild(node);
  setTimeout(() => node.remove(), 3200);
}

function setAuth(token, user) {
  state.token = token;
  state.user = user;
  localStorage.setItem("token", token);
}

function logout() {
  localStorage.removeItem("token");
  localStorage.removeItem("activeProjectId");
  state.token = "";
  state.user = null;
  state.projectData = null;
  if (state.ws) state.ws.close();
  renderAuth();
}

function renderAuth(mode = "login") {
  app.innerHTML = `
    <section class="auth-shell">
      <div class="auth-copy">
        <div class="brand"><img src="/assets/board-mark.svg" alt=""> Collab Board</div>
        <h1>Plan the work, assign the work, talk where the work lives.</h1>
        <p>Create shared project boards, move task cards across stages, keep comments attached to decisions, and see updates from your team in real time.</p>
      </div>
      <div class="auth-panel">
        <div class="tabs">
          <button class="${mode === "login" ? "active" : ""}" data-mode="login">Log in</button>
          <button class="${mode === "register" ? "active" : ""}" data-mode="register">Sign up</button>
        </div>
        <form class="form" id="auth-form">
          ${mode === "register" ? `<label>Name<input name="name" autocomplete="name" required></label>` : ""}
          <label>Email<input name="email" type="email" autocomplete="email" value="${mode === "login" ? "avery@example.com" : ""}" required></label>
          <label>Password<input name="password" type="password" autocomplete="current-password" value="${mode === "login" ? "password123" : ""}" minlength="6" required></label>
          <button class="primary" type="submit">${mode === "login" ? "Log in" : "Create account"}</button>
          <p class="error" id="auth-error"></p>
        </form>
      </div>
    </section>
  `;

  app.querySelectorAll("[data-mode]").forEach((button) => {
    button.addEventListener("click", () => renderAuth(button.dataset.mode));
  });

  app.querySelector("#auth-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      const data = await api(`/api/auth/${mode === "login" ? "login" : "register"}`, {
        method: "POST",
        body: JSON.stringify(Object.fromEntries(form))
      });
      setAuth(data.token, data.user);
      await loadApp();
    } catch (error) {
      app.querySelector("#auth-error").textContent = error.message;
    }
  });
}

async function loadApp() {
  try {
    const [me, users, projects] = await Promise.all([
      api("/api/me"),
      api("/api/users"),
      api("/api/projects")
    ]);
    state.user = me.user;
    state.users = users.users;
    state.projects = projects.projects;
    if (!state.activeProjectId || !state.projects.some((project) => project.id === state.activeProjectId)) {
      state.activeProjectId = state.projects[0]?.id || "";
    }
    if (state.activeProjectId) {
      await loadProject(state.activeProjectId, false);
    }
    connectWs();
    renderApp();
  } catch {
    logout();
  }
}

async function loadProject(projectId, shouldRender = true) {
  state.activeProjectId = projectId;
  localStorage.setItem("activeProjectId", projectId);
  state.projectData = await api(`/api/projects/${projectId}`);
  if (state.ws?.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify({ type: "subscribe", projectIds: state.projects.map((project) => project.id) }));
  }
  if (shouldRender) renderApp();
}

function connectWs() {
  if (state.ws) state.ws.close();
  const protocol = location.protocol === "https:" ? "wss" : "ws";
  state.ws = new WebSocket(`${protocol}://${location.host}`);
  state.ws.addEventListener("open", () => {
    state.ws.send(JSON.stringify({ type: "subscribe", projectIds: state.projects.map((project) => project.id) }));
  });
  state.ws.addEventListener("message", async (event) => {
    const message = JSON.parse(event.data);
    if (message.event === "notification" && message.payload.userId === state.user.id) {
      toast(message.payload.message);
    }
    if (message.projectId === state.activeProjectId && message.payload) {
      state.projectData = message.payload;
      renderApp();
    } else {
      const projects = await api("/api/projects");
      state.projects = projects.projects;
      renderApp();
    }
  });
}

function renderApp() {
  const project = state.projectData?.project;
  app.innerHTML = `
    <section class="app-shell">
      <aside class="sidebar">
        <div class="brand"><img src="/assets/board-mark.svg" alt=""> Collab Board</div>
        <div class="user-strip">
          <span class="avatar">${escapeHtml(state.user.avatar || initials(state.user.name))}</span>
          <div>
            <strong>${escapeHtml(state.user.name)}</strong>
            <p>${escapeHtml(state.user.email)}</p>
          </div>
        </div>
        <button class="primary" id="new-project">+ Project</button>
        <div class="project-list">
          ${state.projects.map((item) => `
            <button class="project-item ${item.id === state.activeProjectId ? "active" : ""}" data-project="${item.id}">
              ${escapeHtml(item.name)}
            </button>
          `).join("")}
        </div>
        <button class="ghost" id="logout">Log out</button>
      </aside>
      <section class="content">
        <header class="topbar">
          <div class="title-group">
            <h1>${escapeHtml(project?.name || "Create a project")}</h1>
            <p>${escapeHtml(project?.description || "Group projects, task cards, comments, and live updates.")}</p>
          </div>
          <div class="actions">
            ${project ? `
              <button class="ghost notif" id="notifications">Notifications <span class="badge">${unreadCount()}</span></button>
              <button class="secondary" id="add-member">+ Member</button>
              <button class="primary" id="new-task">+ Task</button>
            ` : ""}
          </div>
        </header>
        ${project ? renderBoard() : `<div class="board"><div class="empty">No projects yet.</div></div>`}
      </section>
    </section>
  `;

  app.querySelector("#logout").addEventListener("click", logout);
  app.querySelector("#new-project").addEventListener("click", openProjectModal);
  app.querySelectorAll("[data-project]").forEach((button) => {
    button.addEventListener("click", () => loadProject(button.dataset.project));
  });
  app.querySelector("#new-task")?.addEventListener("click", () => openTaskModal());
  app.querySelector("#add-member")?.addEventListener("click", openMemberModal);
  app.querySelector("#notifications")?.addEventListener("click", openNotifications);
  app.querySelectorAll("[data-task]").forEach((button) => {
    button.addEventListener("click", () => openTaskModal(button.dataset.task));
  });
}

function unreadCount() {
  return (state.projectData?.notifications || []).filter((item) => item.userId === state.user.id && !item.read).length;
}

function renderBoard() {
  const project = state.projectData.project;
  return `
    <div class="board">
      ${project.columns.map((column) => {
        const tasks = state.projectData.tasks.filter((task) => task.column === column);
        return `
          <section class="column">
            <div class="column-header">${escapeHtml(column)} <span class="count">${tasks.length}</span></div>
            <div class="cards">
              ${tasks.length ? tasks.map(renderTaskCard).join("") : `<div class="empty">Drop the next task here.</div>`}
            </div>
          </section>
        `;
      }).join("")}
    </div>
  `;
}

function renderTaskCard(task) {
  const assignee = state.projectData.members.find((member) => member.id === task.assigneeId);
  const comments = state.projectData.comments.filter((comment) => comment.taskId === task.id).length;
  return `
    <button class="task-card" data-task="${task.id}" data-priority="${escapeHtml(task.priority)}">
      <h3>${escapeHtml(task.title)}</h3>
      <p>${escapeHtml(task.description || "No description yet.")}</p>
      <div class="meta">
        <span class="pill">${escapeHtml(task.priority)}</span>
        <span>${comments} comments</span>
      </div>
      <div class="meta">
        <span>${assignee ? escapeHtml(assignee.name) : "Unassigned"}</span>
        <span>${task.dueDate ? escapeHtml(task.dueDate) : ""}</span>
      </div>
    </button>
  `;
}

function openModal(title, body) {
  modal.innerHTML = `
    <div class="modal">
      <div class="modal-header">
        <h2>${escapeHtml(title)}</h2>
        <button class="ghost" id="close-modal">Close</button>
      </div>
      <div class="modal-body">${body}</div>
    </div>
  `;
  modal.querySelector("#close-modal").addEventListener("click", () => modal.close());
  modal.showModal();
}

function openProjectModal() {
  openModal("New project", `
    <form class="form" id="project-form">
      <label>Name<input name="name" required></label>
      <label>Description<textarea name="description"></textarea></label>
      <label>Members<select name="memberIds" multiple size="5">
        ${state.users.filter((user) => user.id !== state.user.id).map((user) => `<option value="${user.id}">${escapeHtml(user.name)}</option>`).join("")}
      </select></label>
      <button class="primary" type="submit">Create project</button>
    </form>
  `);
  modal.querySelector("#project-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const data = await api("/api/projects", {
      method: "POST",
      body: JSON.stringify({
        name: form.get("name"),
        description: form.get("description"),
        memberIds: form.getAll("memberIds")
      })
    });
    modal.close();
    const projects = await api("/api/projects");
    state.projects = projects.projects;
    await loadProject(data.project.id);
  });
}

function memberOptions(selected = "") {
  return [`<option value="">Unassigned</option>`, ...state.projectData.members.map((member) => (
    `<option value="${member.id}" ${selected === member.id ? "selected" : ""}>${escapeHtml(member.name)}</option>`
  ))].join("");
}

function openTaskModal(taskId = "") {
  const task = state.projectData.tasks.find((item) => item.id === taskId) || {
    title: "",
    description: "",
    column: columns[0],
    assigneeId: "",
    priority: "Medium",
    dueDate: ""
  };
  const comments = task.id ? state.projectData.comments.filter((comment) => comment.taskId === task.id) : [];
  openModal(task.id ? "Task details" : "New task", `
    <form class="form" id="task-form">
      <label>Title<input name="title" value="${escapeHtml(task.title)}" required></label>
      <label>Description<textarea name="description">${escapeHtml(task.description)}</textarea></label>
      <div class="grid-two">
        <label>Stage<select name="column">${state.projectData.project.columns.map((column) => `<option ${task.column === column ? "selected" : ""}>${escapeHtml(column)}</option>`).join("")}</select></label>
        <label>Assignee<select name="assigneeId">${memberOptions(task.assigneeId)}</select></label>
      </div>
      <div class="grid-two">
        <label>Priority<select name="priority">${["Low", "Medium", "High", "Urgent"].map((item) => `<option ${task.priority === item ? "selected" : ""}>${item}</option>`).join("")}</select></label>
        <label>Due date<input name="dueDate" type="date" value="${escapeHtml(task.dueDate)}"></label>
      </div>
      <div class="actions">
        <button class="primary" type="submit">${task.id ? "Save task" : "Create task"}</button>
        ${task.id ? `<button class="danger" type="button" id="delete-task">Delete</button>` : ""}
      </div>
    </form>
    ${task.id ? `
      <h3>Comments</h3>
      <div class="comments">
        ${comments.length ? comments.map((comment) => {
          const author = state.projectData.members.find((member) => member.id === comment.userId);
          return `<div class="comment"><strong>${escapeHtml(author?.name || "Teammate")}</strong><p>${escapeHtml(comment.body)}</p></div>`;
        }).join("") : `<div class="empty">No comments yet.</div>`}
      </div>
      <form class="form" id="comment-form">
        <label>Add comment<textarea name="body" required></textarea></label>
        <button class="secondary" type="submit">Post comment</button>
      </form>
    ` : ""}
  `);

  modal.querySelector("#task-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget));
    await api(task.id ? `/api/tasks/${task.id}` : `/api/projects/${state.activeProjectId}/tasks`, {
      method: task.id ? "PATCH" : "POST",
      body: JSON.stringify(form)
    });
    modal.close();
    await loadProject(state.activeProjectId);
  });

  modal.querySelector("#delete-task")?.addEventListener("click", async () => {
    await api(`/api/tasks/${task.id}`, { method: "DELETE" });
    modal.close();
    await loadProject(state.activeProjectId);
  });

  modal.querySelector("#comment-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await api(`/api/tasks/${task.id}/comments`, {
      method: "POST",
      body: JSON.stringify({ body: form.get("body") })
    });
    await loadProject(state.activeProjectId);
    openTaskModal(task.id);
  });
}

function openMemberModal() {
  const existing = new Set(state.projectData.project.memberIds);
  openModal("Add members", `
    <form class="form" id="member-form">
      <label>People<select name="memberIds" multiple size="7">
        ${state.users.filter((user) => !existing.has(user.id)).map((user) => `<option value="${user.id}">${escapeHtml(user.name)} (${escapeHtml(user.email)})</option>`).join("")}
      </select></label>
      <button class="primary" type="submit">Add selected</button>
    </form>
  `);
  modal.querySelector("#member-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await api(`/api/projects/${state.activeProjectId}/members`, {
      method: "POST",
      body: JSON.stringify({ memberIds: form.getAll("memberIds") })
    });
    modal.close();
    await loadProject(state.activeProjectId);
  });
}

function openNotifications() {
  const items = (state.projectData.notifications || []).filter((item) => item.userId === state.user.id).slice(0, 20);
  openModal("Notifications", `
    <div class="comments">
      ${items.length ? items.map((item) => `
        <div class="comment">
          <strong>${item.read ? "Read" : "New"}</strong>
          <p>${escapeHtml(item.message)}</p>
        </div>
      `).join("") : `<div class="empty">You are all caught up.</div>`}
    </div>
    <button class="primary" id="mark-read">Mark all read</button>
  `);
  modal.querySelector("#mark-read").addEventListener("click", async () => {
    await api("/api/notifications/read", { method: "PATCH" });
    modal.close();
    await loadProject(state.activeProjectId);
  });
}

if (state.token) {
  loadApp();
} else {
  renderAuth();
}
