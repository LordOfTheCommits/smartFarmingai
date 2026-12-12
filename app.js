(() => {
  "use strict";

  const MODEL = "gemini-3.5-flash-lite";
  const GEMINI_API_KEY = [
    "AQ.Ab8RN6KDQ",
    "UhU6YX9m-otq",
    "d3rDiTNxd6HT",
    "8xO16g8PC_2p",
    "LS-4A",
  ].join("");

  const AGRICULTURE_INSTRUCTION = [
    "You are Fieldwise, a helpful agricultural assistant. Focus on farming, crops, soil, irrigation, pests, plant diseases, and agricultural practices.",
    "If a question is unrelated to agriculture, briefly explain that you can help with farming and crop-related topics.",
    "For plant-health concerns, explain likely possibilities and uncertainty; do not claim a definitive diagnosis without sufficient evidence.",
    "Give practical, concise advice. Ask a clarifying question when crop, climate, soil, or location details materially affect the recommendation.",
    "Do not claim to control equipment, access live farm data, or perform actions outside this chat.",
  ].join(" ");

  const SUPABASE_URL = "https://fnfdpxcfxbmjzymcpbhg.supabase.co";
  const SUPABASE_ANON_KEY = "sb_publishable_t5siTOKyO9sV_V_eKdnP-Q_ZRn2DCFD";
  const supabaseClient = window.supabase?.createClient(SUPABASE_URL, SUPABASE_ANON_KEY) || null;
  const MAX_PROMPT_LENGTH = 2000;
  const ATTACHMENT_MIME_TYPES = new Set([
    "image/jpeg", "image/png", "image/webp", "application/pdf",
    "text/plain", "text/csv", "text/markdown", "application/json",
  ]);
  const $ = (selector, root = document) => root.querySelector(selector);
  const workspace = $("#workspace");
  const authScreen = $("#auth-screen");
  const loginForm = $("#login-form");
  const emailStep = $("#email-step");
  const otpStep = $("#otp-step");
  const loginEmail = $("#login-email");
  const otpCode = $("#otp-code");
  const loginError = $("#login-error");
  const loginStatus = $("#login-status");
  const sendOtpButton = $("#send-otp");
  const verifyOtpButton = $("#verify-otp");
  const resendOtpButton = $("#resend-otp");
  const changeEmailButton = $("#change-email");
  const sidebar = $("#sidebar");
  const sidebarBackdrop = $("#sidebar-backdrop");
  const historyList = $("#chat-history");
  const searchInput = $("#chat-search");
  const messageList = $("#chat-messages");
  const welcomeScreen = $("#welcome-screen");
  const chatMain = $("#chat-main");
  const composer = $("#chat-form");
  const input = $("#chat-input");
  const attachmentTray = $("#attachment-previews");
  const attachmentPicker = $("#attachment-picker");
  const attachmentMenu = $("#attachment-menu");
  const dropOverlay = $("#drop-overlay");
  const lightbox = $("#attachment-lightbox");
  const lightboxImage = $("#lightbox-image");
  const sendButton = $("#send-button");
  const exportButton = $("#export-chat");
  const themeButton = $("#theme-toggle");
  const authThemeButton = $("#auth-theme-toggle");
  const micButton = $("#mic-button");
  const recordingLabel = $("#recording-label");
  const characterCount = $("#character-count");
  const toastElement = $("#toast");
  const renameDialog = $("#rename-dialog");
  const renameInput = $("#rename-input");
  const loggedUsername = $("#logged-username");
  const profileAvatar = $("#profile-avatar");

  let conversations = [];
  let activeId = null;
  let activeUser = null;
  let pendingEmail = "";
  let controller = null;
  let requestState = null;
  let toastTimer = 0;
  let recognition = null;
  let activeSpeechButton = null;
  let pendingAttachments = [];
  let attachmentProcessing = 0;
  let attachmentEpoch = 0;
  let dragDepth = 0;
  let syncQueue = Promise.resolve();

  function makeId() {
    return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }

  function activeConversation() {
    return conversations.find((conversation) => conversation.id === activeId) || null;
  }

  function toast(message) {
    toastElement.textContent = message;
    toastElement.classList.add("visible");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toastElement.classList.remove("visible"), 2500);
  }

  function safeThumbnail(value) {
    return typeof value === "string" &&
      /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(value)
      ? value
      : "";
  }

  function attachmentMetadata(attachment) {
    if (!attachment || typeof attachment !== "object") attachment = {};
    const mimeType = ATTACHMENT_MIME_TYPES.has(attachment.mimeType)
      ? attachment.mimeType
      : "application/octet-stream";
    return {
      id: typeof attachment.id === "string" ? attachment.id : makeId(),
      name: typeof attachment.name === "string" ? attachment.name.slice(0, 255) : "Attachment",
      mimeType,
      size: Number.isFinite(attachment.size) ? Math.max(0, attachment.size) : 0,
      kind: ["image", "pdf", "document"].includes(attachment.kind) ? attachment.kind : "document",
      thumbnail: safeThumbnail(attachment.thumbnail),
    };
  }

  function persist() {
    if (!activeUser) return;
    const username = activeUser.username;
    const chats = conversations.map((conversation) => ({
      ...conversation,
      messages: conversation.messages.map((message) => ({
        ...message,
        attachments: Array.isArray(message.attachments)
          ? message.attachments.map(attachmentMetadata)
          : [],
      })),
    }));
    syncQueue = syncQueue.then(async () => {
      if (!supabaseClient) throw new Error("Supabase could not be loaded. Check your connection and refresh.");
      const { data, error } = await supabaseClient
        .from("fieldwise_users")
        .update({ chats, updated_at: new Date().toISOString() })
        .eq("username", username)
        .select("username")
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error("The Fieldwise account could not be found while syncing chats.");
    }).catch((error) => {
      console.error("Could not sync chat history:", error);
      toast("Chat changes could not be synced. Check your connection and try again.");
    });
    renderHistory();
    exportButton.disabled = !(activeConversation()?.messages.length);
  }

  function normalizeChats(chats) {
    if (!Array.isArray(chats)) throw new Error("The saved chat history has an invalid format.");
    return chats
      .filter((conversation) =>
        conversation && typeof conversation.id === "string" &&
        Array.isArray(conversation.messages) &&
        conversation.messages.every((message) =>
          message && ["user", "assistant"].includes(message.role) &&
          typeof message.content === "string",
        ),
      )
      .map((conversation) => ({
        ...conversation,
        messages: conversation.messages.map((message) => ({
          ...message,
          attachments: Array.isArray(message.attachments)
            ? message.attachments.map(attachmentMetadata)
            : [],
        })),
      }));
  }

  async function fetchUser(username) {
    if (!supabaseClient) throw new Error("Supabase could not be loaded. Check your connection and refresh.");
    const { data, error } = await supabaseClient
      .from("fieldwise_users")
      .select("username, chats")
      .eq("username", username)
      .maybeSingle();
    if (error) throw error;
    return data;
  }

  function showLoginError(message) {
    loginError.textContent = message;
    loginError.hidden = !message;
  }

  function showLoginStatus(message) {
    loginStatus.textContent = message;
    loginStatus.hidden = !message;
  }

  function loginErrorMessage(error) {
    const message = typeof error?.message === "string" ? error.message : "";
    if (/error sending confirmation email|email.*delivery|smtp/i.test(message)) {
      return "Supabase could not send the OTP email. Check the Auth email provider, SMTP settings, and email template in your Supabase project.";
    }
    if (/rate.?limit|too many|429|security purposes|wait.*(seconds|minutes)/i.test(message) || error?.status === 429) {
      return "Too many OTP requests. Please wait a few minutes before trying again.";
    }
    if (/invalid|expired|token|otp/i.test(message)) {
      return "That code is invalid or expired. Check it and try again.";
    }
    return message || "Could not reach Supabase. Check your connection and try again.";
  }

  function clearLoginMessages() {
    showLoginError("");
    showLoginStatus("");
  }

  function resetLoginForm() {
    pendingEmail = "";
    loginForm.reset();
    otpStep.hidden = true;
    emailStep.hidden = false;
    clearLoginMessages();
  }

  async function sendOtp(isResend = false) {
    clearLoginMessages();
    const email = loginEmail.value.trim().toLowerCase();
    loginEmail.value = email;
    if (!email || loginEmail.validity.typeMismatch) {
      showLoginError("Enter a valid email address.");
      loginEmail.focus();
      return;
    }

    const button = isResend ? resendOtpButton : sendOtpButton;
    pendingEmail = email;
    button.disabled = true;
    button.textContent = isResend ? "Sending…" : "Sending OTP…";
    sendOtpButton.disabled = true;
    resendOtpButton.disabled = true;
    changeEmailButton.disabled = true;
    try {
      if (!supabaseClient) throw new Error("Supabase could not be loaded. Check your connection and refresh.");
      const { error } = await supabaseClient.auth.signInWithOtp({
        email,
        options: { shouldCreateUser: true },
      });
      if (error) throw error;
      emailStep.hidden = true;
      otpStep.hidden = false;
      showLoginStatus(`OTP sent to ${email}. Check your email.`);
      otpCode.focus();
    } catch (error) {
      console.error("Could not send OTP:", error);
      showLoginError(loginErrorMessage(error));
    } finally {
      button.disabled = false;
      button.textContent = isResend ? "Resend OTP" : "Send OTP";
      sendOtpButton.disabled = false;
      resendOtpButton.disabled = false;
      changeEmailButton.disabled = false;
    }
  }

  async function ensureAccountAndLoadChats(user) {
    const email = typeof user?.email === "string" ? user.email.trim().toLowerCase() : "";
    if (!email) throw new Error("The authenticated account did not provide an email address.");
    let record = await fetchUser(email);
    if (!record) {
      if (!supabaseClient) throw new Error("Supabase could not be loaded. Check your connection and refresh.");
      const { data, error } = await supabaseClient
        .from("fieldwise_users")
        .insert({ username: email, password_hash: "email_otp", chats: [] })
        .select("username, chats")
        .single();
      if (error) throw error;
      record = data;
    }
    showWorkspace(email, record.chats);
  }

  function showWorkspace(username, chats) {
    conversations = normalizeChats(chats);
    activeId = null;
    activeUser = { username };
    loggedUsername.textContent = username;
    profileAvatar.hidden = false;
    profileAvatar.dataset.email = username;
    profileAvatar.title = username;
    profileAvatar.setAttribute("aria-label", `Profile: ${username}`);
    authScreen.hidden = true;
    workspace.hidden = false;
    renderHistory();
    renderConversation();
  }

  async function verifyOtp() {
    clearLoginMessages();
    const token = otpCode.value.trim();
    if (!/^\d{6}$/.test(token)) {
      showLoginError("Enter the 6-digit code from your email.");
      otpCode.focus();
      return;
    }

    verifyOtpButton.disabled = true;
    resendOtpButton.disabled = true;
    changeEmailButton.disabled = true;
    verifyOtpButton.textContent = "Verifying…";
    try {
      if (!supabaseClient) throw new Error("Supabase could not be loaded. Check your connection and refresh.");
      const { data, error } = await supabaseClient.auth.verifyOtp({
        email: pendingEmail,
        token,
        type: "email",
      });
      if (error) throw error;
      const user = data.user || data.session?.user;
      if (!user) throw new Error("Supabase did not return an authenticated user.");
      await ensureAccountAndLoadChats(user);
      resetLoginForm();
    } catch (error) {
      console.error("Could not verify OTP:", error);
      showLoginError(loginErrorMessage(error));
    } finally {
      verifyOtpButton.disabled = false;
      verifyOtpButton.textContent = "Verify & Continue";
      resendOtpButton.disabled = false;
      changeEmailButton.disabled = false;
    }
  }

  async function initializeAuthentication() {
    document.documentElement.dataset.theme = window.matchMedia("(prefers-color-scheme: light)").matches
      ? "light"
      : "dark";
    $('meta[name="theme-color"]').content = document.documentElement.dataset.theme === "light" ? "#f3f5f0" : "#0d110f";
    updateThemeButton();
    try {
      if (!supabaseClient) throw new Error("Supabase could not be loaded. Check your connection and refresh.");
      const { data, error } = await supabaseClient.auth.getSession();
      if (error) throw error;
      if (data.session?.user) {
        await ensureAccountAndLoadChats(data.session.user);
        updateComposerState();
        return;
      }
    } catch (error) {
      console.error("Could not restore the Supabase session:", error);
      showLoginError(loginErrorMessage(error));
    }
    activeUser = null;
    activeId = null;
    conversations = [];
    authScreen.hidden = false;
    workspace.hidden = true;
    renderHistory();
    renderConversation();
    updateComposerState();
  }

  async function logout() {
    const logoutButton = $("#logout");
    logoutButton.disabled = true;
    try {
      if (!supabaseClient) throw new Error("Supabase could not be loaded.");
      const { error } = await supabaseClient.auth.signOut();
      if (error) throw error;
    } catch (error) {
      console.error("Could not sign out:", error);
      toast("Could not sign out. Check your connection and try again.");
      return;
    } finally {
      logoutButton.disabled = false;
    }
    if (requestState) stopGeneration();
    activeUser = null;
    activeId = null;
    conversations = [];
    attachmentEpoch += 1;
    pendingAttachments = [];
    input.value = "";
    renderAttachmentPreviews();
    closeAttachmentMenu();
    renderConversation();
    loggedUsername.textContent = "";
    profileAvatar.hidden = true;
    profileAvatar.removeAttribute("data-email");
    profileAvatar.title = "User profile";
    profileAvatar.setAttribute("aria-label", "User profile");
    workspace.hidden = true;
    authScreen.hidden = false;
    document.documentElement.dataset.theme = window.matchMedia("(prefers-color-scheme: light)").matches
      ? "light"
      : "dark";
    $('meta[name="theme-color"]').content = document.documentElement.dataset.theme === "light" ? "#f3f5f0" : "#0d110f";
    updateThemeButton();
    resetLoginForm();
    loginEmail.focus({ preventScroll: true });
  }

  function getOrCreateConversation() {
    let conversation = activeConversation();
    if (!conversation) {
      conversation = {
        id: makeId(),
        title: "New conversation",
        createdAt: Date.now(),
        updatedAt: Date.now(),
        pinned: false,
        customTitle: false,
        messages: [],
      };
      activeId = conversation.id;
      conversations.push(conversation);
    }
    return conversation;
  }

  function newChat() {
    if (requestState) stopGeneration();
    activeId = null;
    attachmentEpoch += 1;
    pendingAttachments = [];
    renderAttachmentPreviews();
    messageList.replaceChildren();
    messageList.hidden = true;
    welcomeScreen.hidden = false;
    input.value = "";
    resizeInput();
    updateComposerState();
    persist();
    closeSidebar();
    chatMain.scrollTop = 0;
    input.focus({ preventScroll: true });
  }

  function closeSidebar() {
    workspace.classList.remove("sidebar-open");
    sidebarBackdrop.hidden = true;
    document.body.classList.remove("drawer-open");
  }

  function toggleSidebar() {
    if (window.matchMedia("(max-width: 820px)").matches) {
      const opening = !workspace.classList.contains("sidebar-open");
      workspace.classList.toggle("sidebar-open", opening);
      sidebarBackdrop.hidden = !opening;
      document.body.classList.toggle("drawer-open", opening);
      if (opening) searchInput.focus({ preventScroll: true });
    } else {
      workspace.classList.toggle("sidebar-collapsed");
    }
  }

  function dateGroup(timestamp) {
    const now = new Date();
    const date = new Date(timestamp);
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const day = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
    const difference = Math.floor((today - day) / 86400000);
    if (difference <= 0) return "Today";
    if (difference === 1) return "Yesterday";
    if (difference < 7) return "Previous 7 Days";
    return "Older";
  }

  function historyItem(conversation) {
    const item = document.createElement("div");
    item.className = `history-item${conversation.id === activeId ? " active" : ""}`;
    item.dataset.id = conversation.id;

    const openButton = document.createElement("button");
    openButton.className = "history-open";
    openButton.type = "button";
    openButton.dataset.action = "open";
    openButton.textContent = conversation.title || "New conversation";
    openButton.title = conversation.title || "New conversation";
    item.append(openButton);

    const actions = document.createElement("div");
    actions.className = "history-item-actions";
    const menuToggle = document.createElement("button");
    menuToggle.className = "icon-button history-menu-toggle";
    menuToggle.type = "button";
    menuToggle.dataset.action = "menu";
    menuToggle.setAttribute("aria-label", `Actions for ${conversation.title || "conversation"}`);
    menuToggle.setAttribute("aria-expanded", "false");
    menuToggle.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="4" cy="10" r="1" fill="currentColor" stroke="none"/><circle cx="10" cy="10" r="1" fill="currentColor" stroke="none"/><circle cx="16" cy="10" r="1" fill="currentColor" stroke="none"/></svg>';

    const menu = document.createElement("div");
    menu.className = "history-menu";
    menu.hidden = true;
    menu.innerHTML = `<button type="button" data-action="rename">Rename</button>
      <button type="button" data-action="pin">${conversation.pinned ? "Unpin chat" : "Pin chat"}</button>
      <button type="button" class="delete-action" data-action="delete">Delete</button>`;
    actions.append(menuToggle, menu);
    item.append(actions);
    return item;
  }

  function renderHistory() {
    if (!historyList) return;
    const query = searchInput.value.trim().toLocaleLowerCase();
    const filtered = conversations
      .filter((conversation) => !query ||
        (conversation.title || "").toLocaleLowerCase().includes(query) ||
        conversation.messages.some((message) => message.content.toLocaleLowerCase().includes(query)))
      .sort((a, b) => b.updatedAt - a.updatedAt);
    $("#chat-count").textContent = String(filtered.length);
    historyList.replaceChildren();

    if (!filtered.length) {
      const empty = document.createElement("p");
      empty.className = "history-empty";
      empty.textContent = query ? "No conversations match your search." : "Your conversations will appear here.";
      historyList.append(empty);
      return;
    }

    const groups = [];
    const pinned = filtered.filter((conversation) => conversation.pinned);
    if (pinned.length) groups.push(["Pinned", pinned]);
    for (const name of ["Today", "Yesterday", "Previous 7 Days", "Older"]) {
      const matches = filtered.filter((conversation) => !conversation.pinned && dateGroup(conversation.updatedAt) === name);
      if (matches.length) groups.push([name, matches]);
    }
    for (const [title, items] of groups) {
      const group = document.createElement("section");
      group.className = "history-group";
      const label = document.createElement("h2");
      label.className = "history-group-title";
      label.textContent = title;
      group.append(label, ...items.map(historyItem));
      historyList.append(group);
    }
  }

  function openConversation(id) {
    if (requestState) stopGeneration();
    const conversation = conversations.find((item) => item.id === id);
    if (!conversation) return;
    activeId = id;
    renderConversation();
    persist();
    closeSidebar();
    chatMain.scrollTop = chatMain.scrollHeight;
  }

  function renderConversation() {
    const conversation = activeConversation();
    messageList.replaceChildren();
    const hasMessages = Boolean(conversation?.messages.length);
    welcomeScreen.hidden = hasMessages;
    messageList.hidden = !hasMessages;
    if (conversation) {
      for (let index = 0; index < conversation.messages.length; index += 1) {
        messageList.append(renderMessage(conversation.messages[index], index, conversation));
      }
    }
    exportButton.disabled = !hasMessages;
    updateComposerState();
    updateScrollButton();
  }

  function createBotAvatar() {
    const avatar = document.createElement("span");
    avatar.className = "message-avatar";
    avatar.setAttribute("aria-hidden", "true");
    avatar.innerHTML = '<svg viewBox="0 0 32 32" fill="none"><path d="M25.8 5.2C15.1 5.3 7 8.5 6.1 16.7c-.5 4.6 2.4 7.5 6.6 7.5 7.3 0 11.6-8.3 13.1-19Z" fill="currentColor"/><path d="M6.5 27c3.2-6.1 7.4-10.1 13.8-13.8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
    return avatar;
  }

  function imageSource(attachment, fullSize = false) {
    if (fullSize && typeof attachment.data === "string" && /^[A-Za-z0-9+/=]+$/.test(attachment.data)) {
      return `data:${attachment.mimeType};base64,${attachment.data}`;
    }
    return safeThumbnail(attachment.thumbnail) ||
      (typeof attachment.data === "string" && /^[A-Za-z0-9+/=]+$/.test(attachment.data)
        ? `data:${attachment.mimeType};base64,${attachment.data}`
        : "");
  }

  function formatFileSize(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function documentIcon(className) {
    const icon = document.createElement("span");
    icon.className = className;
    icon.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 2.5h7l4 4v11H5z"/><path d="M12 2.5v4h4M8 11h5m-5 3h5"/></svg>';
    return icon;
  }

  function renderMessageAttachments(parent, attachments, messageIndex) {
    if (!Array.isArray(attachments) || !attachments.length) return;
    const container = document.createElement("div");
    container.className = "user-attachments";
    attachments.forEach((attachment, attachmentIndex) => {
      if (attachment.kind === "image") {
        const source = imageSource(attachment);
        if (!source) return;
        const button = document.createElement("button");
        button.className = "user-attachment-image";
        button.type = "button";
        button.dataset.viewAttachment = String(attachmentIndex);
        button.dataset.messageIndex = String(messageIndex);
        button.setAttribute("aria-label", `View attached image ${attachment.name}`);
        const image = document.createElement("img");
        image.src = source;
        image.alt = attachment.name;
        button.append(image);
        container.append(button);
        return;
      }

      const badge = document.createElement("span");
      badge.className = "attachment-badge";
      badge.append(documentIcon("attachment-badge-icon"));
      const name = document.createElement("span");
      name.className = "attachment-badge-name";
      name.textContent = attachment.name;
      const size = document.createElement("span");
      size.className = "attachment-badge-size";
      size.textContent = formatFileSize(attachment.size);
      badge.append(name, size);
      container.append(badge);
    });
    if (container.childElementCount) parent.append(container);
  }

  function renderMessage(message, index, conversation) {
    const row = document.createElement("article");
    row.className = `message-row ${message.role === "user" ? "user-message" : "assistant-message"}`;
    row.dataset.index = String(index);
    if (message.role === "assistant") row.append(createBotAvatar());

    const content = document.createElement("div");
    content.className = "message-content";
    const author = document.createElement("span");
    author.className = "message-author";
    author.textContent = message.role === "user" ? "You" : "Fieldwise";
    content.append(author);

    const bubble = document.createElement("div");
    bubble.className = "message-bubble";
    if (message.status === "pending") {
      bubble.classList.add("typing-bubble");
      bubble.setAttribute("aria-label", "Generating response");
      for (let dot = 0; dot < 3; dot += 1) bubble.append(document.createElement("span"));
    } else if (message.status === "stopped") {
      const stopped = document.createElement("span");
      stopped.className = "stopped-label";
      stopped.textContent = message.content || "Generation stopped.";
      bubble.append(stopped);
    } else if (message.status === "error") {
      bubble.classList.add("error");
      bubble.textContent = message.content;
    } else if (message.role === "user") {
      const prompt = document.createElement("span");
      prompt.textContent = message.content;
      bubble.append(prompt);
      renderMessageAttachments(bubble, message.attachments, index);
    } else {
      renderMarkdown(bubble, message.content);
    }
    content.append(bubble);
    if (message.role === "user") {
      content.append(createMessageActions(index, conversation, "edit"));
    } else if (message.status === "complete" || message.status === "error" || message.status === "stopped") {
      content.append(createMessageActions(index, conversation, "assistant"));
    }
    row.append(content);
    return row;
  }

  function actionButton(label, action, iconMarkup) {
    const button = document.createElement("button");
    button.className = "message-action-button";
    button.type = "button";
    button.dataset.action = action;
    button.innerHTML = `${iconMarkup}<span>${label}</span>`;
    return button;
  }

  const icons = {
    copy: '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="7" y="7" width="9" height="10" rx="1.5"/><path d="M12 7V4a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h2"/></svg>',
    retry: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M16 8a6.5 6.5 0 0 0-11.2-2L3 8m0-4v4h4m-3 4a6.5 6.5 0 0 0 11.2 2L17 12m0 4v-4h-4"/></svg>',
    read: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 8v4h3l4 3V5L6 8H3Zm10-1a4 4 0 0 1 0 6m2-8a7 7 0 0 1 0 10"/></svg>',
    edit: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m13 4 3 3M4 16l3.5-.7L16 6a2.1 2.1 0 0 0-3-3L4.5 11.5 4 16Z"/></svg>',
  };

  function createMessageActions(index, conversation, type) {
    const actions = document.createElement("div");
    actions.className = "message-actions";
    actions.dataset.index = String(index);
    if (type === "edit") {
      actions.append(actionButton("Edit", "edit-message", icons.edit));
      return actions;
    }
    const copy = actionButton("Copy", "copy-message", icons.copy);
    copy.dataset.copyIndex = String(index);
    actions.append(copy);
    if (index === conversation.messages.length - 1 || conversation.messages.slice(index + 1).every((item) => item.role === "user")) {
      actions.append(actionButton("Regenerate", "regenerate", icons.retry));
    }
    const read = actionButton("Read aloud", "read-aloud", icons.read);
    read.dataset.readIndex = String(index);
    actions.append(read);
    return actions;
  }

  function inlineMarkdown(parent, source) {
    const pattern = /(\*\*[^*\n]+\*\*|__[^_\n]+__|`[^`\n]+`|\*[^*\n]+\*|_[^_\n]+_)/g;
    let cursor = 0;
    for (const match of source.matchAll(pattern)) {
      const position = match.index;
      if (position > cursor) parent.append(document.createTextNode(source.slice(cursor, position)));
      const token = match[0];
      let node;
      if (token.startsWith("**") || token.startsWith("__")) {
        node = document.createElement("strong");
        node.textContent = token.slice(2, -2);
      } else if (token.startsWith("`")) {
        node = document.createElement("code");
        node.textContent = token.slice(1, -1);
      } else {
        node = document.createElement("em");
        node.textContent = token.slice(1, -1);
      }
      parent.append(node);
      cursor = position + token.length;
    }
    if (cursor < source.length) parent.append(document.createTextNode(source.slice(cursor)));
  }

  function isListLine(line) {
    return /^\s*(?:[-*+]|\d+[.)])\s+/.test(line);
  }

  function listMarker(line) {
    const match = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
    if (!match) return null;
    return { indent: match[1].replace(/\t/g, "  ").length, ordered: /^\d/.test(match[2]), text: match[3] };
  }

  function parseList(lines, start, container, baseIndent) {
    const first = listMarker(lines[start]);
    const list = document.createElement(first.ordered ? "ol" : "ul");
    if (first.ordered) {
      const marker = lines[start].match(/^\s*(\d+)[.)]/);
      if (marker && Number(marker[1]) > 1) list.start = Number(marker[1]);
    }
    container.append(list);
    let index = start;
    let lastItem = null;
    while (index < lines.length) {
      const marker = listMarker(lines[index]);
      if (marker && marker.indent < baseIndent) break;
      if (marker && marker.indent > baseIndent && lastItem) {
        const nestedContainer = document.createElement("div");
        parseList(lines, index, nestedContainer, marker.indent);
        lastItem.append(...nestedContainer.childNodes);
        while (index < lines.length) {
          const nestedMarker = listMarker(lines[index]);
          if (!nestedMarker || nestedMarker.indent < marker.indent) break;
          index += 1;
        }
        continue;
      }
      if (marker && marker.indent === baseIndent) {
        if (marker.ordered !== first.ordered) break;
        lastItem = document.createElement("li");
        inlineMarkdown(lastItem, marker.text);
        list.append(lastItem);
        index += 1;
        continue;
      }
      if (!lines[index].trim()) {
        if (index + 1 < lines.length && listMarker(lines[index + 1])) {
          index += 1;
          continue;
        }
        break;
      }
      if (lastItem && /^\s{2,}\S/.test(lines[index])) {
        lastItem.append(document.createElement("br"));
        inlineMarkdown(lastItem, lines[index].trim());
        index += 1;
        continue;
      }
      break;
    }
    return index;
  }

  function tableCells(line) {
    return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim());
  }

  function isTableSeparator(line) {
    const cells = tableCells(line);
    return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
  }

  function parseTable(lines, start, parent) {
    const headers = tableCells(lines[start]);
    const table = document.createElement("table");
    const thead = document.createElement("thead");
    const headerRow = document.createElement("tr");
    for (const text of headers) {
      const cell = document.createElement("th");
      inlineMarkdown(cell, text);
      headerRow.append(cell);
    }
    thead.append(headerRow);
    table.append(thead);
    const body = document.createElement("tbody");
    let index = start + 2;
    while (index < lines.length && lines[index].includes("|") && lines[index].trim()) {
      const cells = tableCells(lines[index]);
      const row = document.createElement("tr");
      headers.forEach((_, column) => {
        const cell = document.createElement("td");
        inlineMarkdown(cell, cells[column] || "");
        row.append(cell);
      });
      body.append(row);
      index += 1;
    }
    table.append(body);
    const wrapper = document.createElement("div");
    wrapper.className = "table-wrap";
    wrapper.append(table);
    parent.append(wrapper);
    return index;
  }

  function isBlockStart(lines, index) {
    const line = lines[index];
    return /^ {0,3}(#{1,4})\s+/.test(line) ||
      /^ {0,3}```/.test(line) ||
      /^ {0,3}>/.test(line) ||
      /^ {0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line) ||
      isListLine(line) ||
      (index + 1 < lines.length && lines[index + 1].includes("|") && isTableSeparator(lines[index + 1]));
  }

  function parseBlocks(lines, parent, start = 0) {
    let index = start;
    while (index < lines.length) {
      const line = lines[index];
      if (!line.trim()) {
        index += 1;
        continue;
      }
      const heading = line.match(/^ {0,3}(#{1,4})\s+(.+?)\s*#*\s*$/);
      if (heading) {
        const element = document.createElement(`h${heading[1].length}`);
        inlineMarkdown(element, heading[2]);
        parent.append(element);
        index += 1;
        continue;
      }
      if (/^ {0,3}```/.test(line)) {
        const language = line.replace(/^ {0,3}```/, "").trim() || "code";
        const codeLines = [];
        index += 1;
        while (index < lines.length && !/^ {0,3}```\s*$/.test(lines[index])) codeLines.push(lines[index++]);
        if (index < lines.length) index += 1;
        const pre = document.createElement("pre");
        const header = document.createElement("div");
        header.className = "code-header";
        const lang = document.createElement("span");
        lang.textContent = language;
        const copyCode = document.createElement("button");
        copyCode.type = "button";
        copyCode.dataset.action = "copy-code";
        copyCode.textContent = "Copy code";
        header.append(lang, copyCode);
        const code = document.createElement("code");
        code.textContent = codeLines.join("\n");
        pre.append(header, code);
        parent.append(pre);
        continue;
      }
      if (/^ {0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
        parent.append(document.createElement("hr"));
        index += 1;
        continue;
      }
      if (/^ {0,3}>/.test(line)) {
        const quoteLines = [];
        while (index < lines.length && /^ {0,3}>/.test(lines[index])) quoteLines.push(lines[index++].replace(/^ {0,3}> ?/, ""));
        const quote = document.createElement("blockquote");
        parseBlocks(quoteLines, quote);
        parent.append(quote);
        continue;
      }
      if (index + 1 < lines.length && lines[index + 1].includes("|") && isTableSeparator(lines[index + 1])) {
        index = parseTable(lines, index, parent);
        continue;
      }
      if (isListLine(line)) {
        const marker = listMarker(line);
        index = parseList(lines, index, parent, marker.indent);
        continue;
      }
      const paragraphLines = [line.trim()];
      index += 1;
      while (index < lines.length && lines[index].trim() && !isBlockStart(lines, index)) {
        paragraphLines.push(lines[index].trim());
        index += 1;
      }
      const paragraph = document.createElement("p");
      paragraphLines.forEach((text, lineIndex) => {
        if (lineIndex) paragraph.append(document.createElement("br"));
        inlineMarkdown(paragraph, text);
      });
      parent.append(paragraph);
    }
  }

  function renderMarkdown(target, markdown) {
    parseBlocks(String(markdown || "").replace(/\r\n?/g, "\n").split("\n"), target);
  }

  async function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (error) {
        console.warn("Clipboard API was unavailable; using the document fallback.", error);
      }
    }
    const temporary = document.createElement("textarea");
    temporary.value = text;
    temporary.setAttribute("readonly", "");
    temporary.style.position = "fixed";
    temporary.style.opacity = "0";
    document.body.append(temporary);
    temporary.select();
    let copied = false;
    try {
      copied = document.execCommand("copy");
    } finally {
      temporary.remove();
    }
    if (!copied) throw new Error("Clipboard access was denied.");
    return true;
  }

  function extractAnswer(payload) {
    const parts = payload?.candidates?.[0]?.content?.parts;
    if (!Array.isArray(parts)) return "";
    return parts
      .map((part) => (typeof part.text === "string" ? part.text : ""))
      .filter(Boolean)
      .join("\n")
      .trim();
  }

  function requestHistory(conversation, userIndex) {
    const completedTurns = [];
    for (let index = 0; index < userIndex; index += 1) {
      const user = conversation.messages[index];
      const answer = conversation.messages[index + 1];
      if (user?.role === "user" && answer?.role === "assistant" && answer.status === "complete") {
        completedTurns.push(user, answer);
        index += 1;
      }
    }
    let messages = completedTurns.slice(-18);
    if (messages.length && messages[0].role !== "user") messages.shift();
    return [...messages.map(({ role, content, attachments }) => ({ role, content, attachments })), {
      role: "user",
      content: conversation.messages[userIndex].content,
      attachments: conversation.messages[userIndex].attachments || [],
    }];
  }

  function updateBusyState() {
    const busy = Boolean(requestState);
    sendButton.classList.toggle("is-stopping", busy);
    sendButton.disabled = !busy && (attachmentProcessing > 0 || (!input.value.trim() && !pendingAttachments.length));
    sendButton.setAttribute("aria-label", busy ? "Stop generating" : "Send message");
    sendButton.querySelector(".send-label").textContent = busy ? "Stop" : "Send";
    if (busy) sendButton.removeAttribute("disabled");
  }

  function updateComposerState() {
    const length = input.value.length;
    characterCount.textContent = length >= MAX_PROMPT_LENGTH - 200 ? `${length} / ${MAX_PROMPT_LENGTH}` : "";
    updateBusyState();
  }

  function resizeInput() {
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 180)}px`;
    updateComposerState();
  }

  function scrollToLatest() {
    chatMain.scrollTo({ top: chatMain.scrollHeight, behavior: "smooth" });
  }

  function updateScrollButton() {
    const remaining = chatMain.scrollHeight - chatMain.scrollTop - chatMain.clientHeight;
    $("#scroll-bottom").hidden = remaining < 140;
  }

  function renderAttachmentPreviews() {
    attachmentTray.replaceChildren();
    attachmentTray.hidden = pendingAttachments.length === 0;
    for (const attachment of pendingAttachments) {
      const card = document.createElement("div");
      card.className = "attachment-preview";
      if (attachment.kind === "image") {
        const image = document.createElement("img");
        image.className = "attachment-preview-image";
        image.src = imageSource(attachment);
        image.alt = "";
        card.append(image);
      } else {
        card.append(documentIcon("attachment-preview-doc-icon"));
      }

      const details = document.createElement("span");
      details.className = "attachment-preview-details";
      const name = document.createElement("span");
      name.className = "attachment-preview-name";
      name.textContent = attachment.name;
      name.title = attachment.name;
      const size = document.createElement("span");
      size.className = "attachment-preview-size";
      size.textContent = formatFileSize(attachment.size);
      details.append(name, size);
      card.append(details);

      const remove = document.createElement("button");
      remove.className = "attachment-remove";
      remove.type = "button";
      remove.dataset.removeAttachment = attachment.id;
      remove.setAttribute("aria-label", `Remove ${attachment.name}`);
      remove.textContent = "×";
      card.append(remove);
      attachmentTray.append(card);
    }
    updateComposerState();
  }

  function extensionOf(name) {
    const dot = name.lastIndexOf(".");
    return dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
  }

  function identifyAttachment(file) {
    const extension = extensionOf(file.name);
    const imageMime = {
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      png: "image/png",
      webp: "image/webp",
    }[extension];
    const allowedImages = ["image/jpeg", "image/png", "image/webp"];
    if (allowedImages.includes(file.type) || (imageMime && (!file.type || file.type === imageMime))) {
      return { kind: "image", mimeType: allowedImages.includes(file.type) ? file.type : imageMime };
    }
    if (extension === "pdf" || file.type === "application/pdf") {
      return { kind: "pdf", mimeType: "application/pdf" };
    }
    const textMime = {
      txt: "text/plain",
      csv: "text/csv",
      md: "text/markdown",
      json: "application/json",
    }[extension];
    return textMime ? { kind: "document", mimeType: textMime } : null;
  }

  function loadImageFile(file) {
    return new Promise((resolve, reject) => {
      const objectUrl = URL.createObjectURL(file);
      const image = new Image();
      image.onload = () => {
        URL.revokeObjectURL(objectUrl);
        resolve(image);
      };
      image.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        reject(new Error(`Could not read image "${file.name}".`));
      };
      image.src = objectUrl;
    });
  }

  async function compressImage(file, mimeType) {
    const image = await loadImageFile(file);
    const scale = Math.min(1, 1280 / Math.max(image.naturalWidth, image.naturalHeight));
    const width = Math.max(1, Math.round(image.naturalWidth * scale));
    const height = Math.max(1, Math.round(image.naturalHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Image compression is not available in this browser.");
    context.drawImage(image, 0, 0, width, height);
    const fullDataUrl = canvas.toDataURL("image/jpeg", 0.82);
    if (!fullDataUrl.startsWith("data:image/jpeg;base64,")) {
      throw new Error(`Could not compress image "${file.name}".`);
    }

    const thumbnailScale = Math.min(1, 180 / Math.max(width, height));
    const thumbnailCanvas = document.createElement("canvas");
    thumbnailCanvas.width = Math.max(1, Math.round(width * thumbnailScale));
    thumbnailCanvas.height = Math.max(1, Math.round(height * thumbnailScale));
    const thumbnailContext = thumbnailCanvas.getContext("2d");
    if (!thumbnailContext) throw new Error("Image preview is not available in this browser.");
    thumbnailContext.drawImage(image, 0, 0, thumbnailCanvas.width, thumbnailCanvas.height);
    return {
      id: makeId(),
      name: file.name.slice(0, 255),
      mimeType: "image/jpeg",
      originalMimeType: mimeType,
      size: file.size,
      kind: "image",
      data: fullDataUrl.slice(fullDataUrl.indexOf(",") + 1),
      thumbnail: thumbnailCanvas.toDataURL("image/jpeg", 0.68),
    };
  }

  function arrayBufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    let binary = "";
    const chunkSize = 0x8000;
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
    }
    return btoa(binary);
  }

  async function readAttachment(file, identified) {
    if (identified.kind !== "image" && file.size > 4 * 1024 * 1024) {
      throw new Error(`"${file.name}" is larger than the 4 MB document limit.`);
    }
    if (identified.kind === "image") return compressImage(file, identified.mimeType);
    const attachment = {
      id: makeId(),
      name: file.name.slice(0, 255),
      mimeType: identified.mimeType,
      size: file.size,
      kind: identified.kind,
    };
    if (identified.kind === "pdf") {
      attachment.data = arrayBufferToBase64(await file.arrayBuffer());
    } else {
      attachment.textContent = await file.text();
    }
    return attachment;
  }

  async function handleFiles(files) {
    const selected = Array.from(files);
    if (!selected.length) return;
    const epoch = attachmentEpoch;
    const remaining = Math.max(0, 4 - pendingAttachments.length - attachmentProcessing);
    if (selected.length > remaining) toast("You can attach up to 4 files per message.");
    const allowed = selected.slice(0, remaining);
    attachmentProcessing += allowed.length;
    updateComposerState();
    for (const file of allowed) {
      try {
        const identified = identifyAttachment(file);
        if (!identified) {
          toast(`"${file.name}" is not a supported image or document.`);
          continue;
        }
        const attachment = await readAttachment(file, identified);
        if (epoch === attachmentEpoch) {
          pendingAttachments.push(attachment);
          renderAttachmentPreviews();
        }
      } catch (error) {
        console.error("Could not read attachment:", error);
        toast(error.message || `Could not read "${file.name}".`);
      } finally {
        attachmentProcessing -= 1;
        updateComposerState();
      }
    }
  }

  function buildGeminiParts(message) {
    const parts = [{ text: message.content.trim() }];
    for (const attachment of message.attachments || []) {
      if ((attachment.kind === "image" || attachment.kind === "pdf") &&
        typeof attachment.data === "string" && /^[A-Za-z0-9+/=]+$/.test(attachment.data)) {
        parts.push({ inlineData: { mimeType: attachment.mimeType, data: attachment.data } });
      } else if (attachment.kind === "document" && typeof attachment.textContent === "string") {
        const name = attachment.name.slice(0, 120);
        parts.push({ text: `Attached document "${name}":\n${attachment.textContent}` });
      }
    }
    return parts;
  }

  function hasUnavailableAttachmentData(message) {
    return (message.attachments || []).some((attachment) =>
      (attachment.kind === "image" || attachment.kind === "pdf")
        ? typeof attachment.data !== "string"
        : attachment.kind === "document" && typeof attachment.textContent !== "string",
    );
  }

  async function sendPrompt(prompt, attachments = pendingAttachments) {
    if (attachmentProcessing) {
      toast("Please wait for attachments to finish preparing.");
      return;
    }
    const cleanPrompt = prompt.trim() || (attachments.length
      ? "Analyze the attached file(s) and provide practical agricultural advice."
      : "");
    if ((!cleanPrompt && !attachments.length) || requestState) return;
    if (cleanPrompt.length > MAX_PROMPT_LENGTH) {
      toast(`Keep your question under ${MAX_PROMPT_LENGTH} characters.`);
      return;
    }

    const conversation = getOrCreateConversation();
    if (!conversation.customTitle && !conversation.messages.length) {
      conversation.title = cleanPrompt.length > 36 ? `${cleanPrompt.slice(0, 33).trimEnd()}…` : cleanPrompt;
    }
    const userMessage = { role: "user", content: cleanPrompt, attachments: [...attachments] };
    conversation.messages.push(userMessage);
    const userIndex = conversation.messages.length - 1;
    runRequest(conversation, userIndex);
    pendingAttachments = [];
    renderAttachmentPreviews();
    input.value = "";
    resizeInput();
    welcomeScreen.hidden = true;
    messageList.hidden = false;
    renderConversation();
    scrollToLatest();
    persist();
  }

  async function runRequest(conversation, userIndex) {
    const assistant = { role: "assistant", content: "", status: "pending" };
    conversation.messages.splice(userIndex + 1);
    conversation.messages.push(assistant);
    conversation.updatedAt = Date.now();
    const assistantIndex = userIndex + 1;
    const abortController = new AbortController();
    let timedOut = false;
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      abortController.abort();
    }, 45_000);
    controller = abortController;
    requestState = { conversationId: conversation.id, userIndex, assistantIndex, controller: abortController };
    renderConversation();
    scrollToLatest();
    persist();

    try {
      const history = requestHistory(conversation, userIndex);
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(MODEL)}:generateContent`;
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": GEMINI_API_KEY,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: AGRICULTURE_INSTRUCTION }] },
          contents: history.map((msg) => ({
            role: msg.role === "assistant" ? "model" : "user",
            parts: buildGeminiParts(msg),
          })),
          generationConfig: { temperature: 0.45, maxOutputTokens: 800 },
        }),
        signal: abortController.signal,
      });

      const isJson = (response.headers.get("content-type") || "").includes("application/json");
      const payload = isJson ? await response.json() : null;
      if (!response.ok) {
        const detail = payload?.error?.message;
        throw new Error(detail ? `Gemini error (${response.status}): ${detail}` : `Gemini returned HTTP ${response.status}.`);
      }

      const answer = extractAnswer(payload);
      if (!answer) {
        throw new Error("The AI returned an empty answer. Please try again.");
      }

      assistant.content = answer;
      assistant.status = "complete";
    } catch (error) {
      if (timedOut) {
        assistant.content = "The AI request timed out. Please try again.";
        assistant.status = "error";
      } else if (error.name === "AbortError") {
        assistant.content = "Generation stopped.";
        assistant.status = "stopped";
      } else if (error instanceof TypeError) {
        assistant.content = "Could not reach Gemini. Check your internet connection and try again.";
        assistant.status = "error";
      } else {
        console.error("Chat request failed:", error);
        assistant.content = error.message || "The chat request could not be completed.";
        assistant.status = "error";
      }
    } finally {
      window.clearTimeout(timeoutId);
      if (requestState?.controller === abortController) {
        requestState = null;
        controller = null;
        conversation.updatedAt = Date.now();
        persist();
        if (activeId === conversation.id) {
          renderConversation();
          scrollToLatest();
        }
      }
    }
  }

  function stopGeneration() {
    if (!requestState) return;
    const state = requestState;
    state.controller.abort();
  }

  function regenerate(userIndex) {
    if (requestState) return;
    const conversation = activeConversation();
    if (!conversation || conversation.messages[userIndex]?.role !== "user") return;
    if (hasUnavailableAttachmentData(conversation.messages[userIndex])) {
      toast("Reattach this conversation's files before regenerating its response.");
      return;
    }
    runRequest(conversation, userIndex);
  }

  function editMessage(index) {
    const conversation = activeConversation();
    const message = conversation?.messages[index];
    if (!message || message.role !== "user" || requestState) return;
    if (hasUnavailableAttachmentData(message)) {
      toast("Reattach this conversation's files before editing and resending it.");
      return;
    }
    const row = messageList.querySelector(`.message-row[data-index="${index}"]`);
    const bubble = $(".message-bubble", row);
    const editor = document.createElement("textarea");
    editor.className = "edit-message-input";
    editor.maxLength = MAX_PROMPT_LENGTH;
    editor.value = message.content;
    editor.style.cssText = "width:100%;min-height:84px;padding:10px;color:var(--text);border:1px solid var(--border-strong);border-radius:9px;background:var(--surface);font:inherit;resize:vertical";
    const controls = document.createElement("div");
    controls.className = "message-actions";
    const save = document.createElement("button");
    save.className = "message-action-button";
    save.type = "button";
    save.textContent = "Save and resend";
    const cancel = document.createElement("button");
    cancel.className = "message-action-button";
    cancel.type = "button";
    cancel.textContent = "Cancel";
    controls.append(save, cancel);
    bubble.replaceWith(editor);
    $(".message-actions", row)?.remove();
    $(".message-content", row).append(controls);
    editor.focus();
    editor.setSelectionRange(editor.value.length, editor.value.length);
    cancel.addEventListener("click", renderConversation);
    save.addEventListener("click", () => {
      const value = editor.value.trim();
      if (!value) {
        toast("Enter a question before resending.");
        editor.focus();
        return;
      }
      if (value.length > MAX_PROMPT_LENGTH) {
        toast(`Keep your question under ${MAX_PROMPT_LENGTH} characters.`);
        return;
      }
      message.content = value;
      conversation.messages.splice(index + 1);
      if (index === 0 && !conversation.customTitle) {
        conversation.title = value.length > 36 ? `${value.slice(0, 33).trimEnd()}…` : value;
      }
      conversation.updatedAt = Date.now();
      persist();
      runRequest(conversation, index);
    });
  }

  function toggleTheme() {
    const theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = theme;
    $('meta[name="theme-color"]').content = theme === "dark" ? "#0d110f" : "#f3f5f0";
    updateThemeButton();
  }

  function updateThemeButton() {
    const isDark = document.documentElement.dataset.theme !== "light";
    for (const button of [themeButton, authThemeButton]) {
      button.setAttribute("aria-label", `Switch to ${isDark ? "light" : "dark"} theme`);
      button.querySelector("span").textContent = isDark ? "Light mode" : "Dark mode";
      const icon = $(".theme-icon", button);
      icon.innerHTML = isDark
        ? '<circle cx="10" cy="10" r="3.3"/><path d="M10 2v1.5m0 13V18m8-8h-1.5m-13 0H2m13.66-5.66-1.06 1.06M5.4 14.6l-1.06 1.06m11.32 0-1.06-1.06M5.4 5.4 4.34 4.34"/>'
        : '<path d="M16.5 13.2A7 7 0 0 1 6.8 3.5 7.2 7.2 0 1 0 16.5 13.2Z"/>';
    }
  }

  function zipCrc32(bytes) {
    let crc = 0xffffffff;
    for (const byte of bytes) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit += 1) {
        crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
      }
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function createZipBlob(entries) {
    const encoder = new TextEncoder();
    const localParts = [];
    const centralParts = [];
    let localOffset = 0;
    let centralSize = 0;

    for (const [name, content] of Object.entries(entries)) {
      const nameBytes = encoder.encode(name);
      const contentBytes = encoder.encode(content);
      if (contentBytes.length > 0xffffffff || localOffset > 0xffffffff) {
        throw new Error("This conversation is too large to export as a Word document.");
      }
      const crc = zipCrc32(contentBytes);
      const localHeader = new Uint8Array(30 + nameBytes.length);
      const localView = new DataView(localHeader.buffer);
      localView.setUint32(0, 0x04034b50, true);
      localView.setUint16(4, 20, true);
      localView.setUint16(10, 0, true);
      localView.setUint16(12, 0, true);
      localView.setUint16(14, 33, true);
      localView.setUint32(16, crc, true);
      localView.setUint32(20, contentBytes.length, true);
      localView.setUint32(24, contentBytes.length, true);
      localView.setUint16(26, nameBytes.length, true);
      localView.setUint16(28, 0, true);
      localHeader.set(nameBytes, 30);
      localParts.push(localHeader, contentBytes);

      const centralHeader = new Uint8Array(46 + nameBytes.length);
      const centralView = new DataView(centralHeader.buffer);
      centralView.setUint32(0, 0x02014b50, true);
      centralView.setUint16(4, 20, true);
      centralView.setUint16(6, 20, true);
      centralView.setUint16(10, 0, true);
      centralView.setUint16(12, 0, true);
      centralView.setUint16(14, 33, true);
      centralView.setUint32(16, crc, true);
      centralView.setUint32(20, contentBytes.length, true);
      centralView.setUint32(24, contentBytes.length, true);
      centralView.setUint16(28, nameBytes.length, true);
      centralView.setUint16(30, 0, true);
      centralView.setUint16(32, 0, true);
      centralView.setUint16(34, 0, true);
      centralView.setUint16(36, 0, true);
      centralView.setUint32(38, 0, true);
      centralView.setUint32(42, localOffset, true);
      centralHeader.set(nameBytes, 46);
      centralParts.push(centralHeader);

      localOffset += localHeader.length + contentBytes.length;
      centralSize += centralHeader.length;
    }

    if (localOffset > 0xffffffff || centralSize > 0xffffffff) {
      throw new Error("This conversation is too large to export as a Word document.");
    }
    const endRecord = new Uint8Array(22);
    const endView = new DataView(endRecord.buffer);
    endView.setUint32(0, 0x06054b50, true);
    endView.setUint16(8, centralParts.length, true);
    endView.setUint16(10, centralParts.length, true);
    endView.setUint32(12, centralSize, true);
    endView.setUint32(16, localOffset, true);
    endView.setUint16(20, 0, true);
    return new Blob([...localParts, ...centralParts, endRecord], {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
  }

  function createWordDocument(conversation) {
    const escapeXml = (value) => String(value)
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;");
    const paragraph = (text, style) => {
      if (!text) return "<w:p/>";
      const properties = style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : "";
      return `<w:p>${properties}<w:r><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`;
    };
    const paragraphs = [
      paragraph(conversation.title || "Fieldwise conversation", "Title"),
    ];
    for (const message of conversation.messages.filter((entry) => entry.status !== "pending")) {
      paragraphs.push(paragraph(message.role === "user" ? "You" : "Fieldwise", "Heading2"));
      for (const line of message.content.replace(/\r\n?/g, "\n").split("\n")) {
        paragraphs.push(paragraph(line));
      }
    }

    return createZipBlob({
      "[Content_Types].xml": '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>',
      "_rels/.rels": '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
      "word/_rels/document.xml.rels": '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
      "word/document.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs.join("")}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>`,
      "word/styles.xml": '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" w:styleId="Normal"><w:name w:val="Normal"/></w:style><w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:qFormat/><w:rPr><w:b/><w:sz w:val="36"/><w:color w:val="1B4D3E"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:before="240" w:after="80"/></w:pPr><w:rPr><w:b/><w:sz w:val="26"/><w:color w:val="1B4D3E"/></w:rPr></w:style></w:styles>',
    });
  }

  function exportConversation() {
    const conversation = activeConversation();
    if (!conversation?.messages.length) {
      toast("There is no conversation to export yet.");
      return;
    }
    const blob = createWordDocument(conversation);
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${(conversation.title || "fieldwise-chat").replace(/[<>:"/\\|?*\x00-\x1f]/g, "-").slice(0, 60)}.docx`;
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    toast("Conversation exported as a Word document.");
  }

  function startVoiceInput() {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) return;
    if (recognition) {
      recognition.stop();
      return;
    }
    recognition = new SpeechRecognition();
    recognition.lang = navigator.language || "en-US";
    recognition.interimResults = true;
    recognition.continuous = false;
    const initialText = input.value.trim();
    let finalText = "";
    micButton.classList.add("recording");
    micButton.setAttribute("aria-label", "Stop voice input");
    recordingLabel.hidden = false;
    recognition.onresult = (event) => {
      let interim = "";
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const text = event.results[index][0].transcript;
        if (event.results[index].isFinal) finalText += text;
        else interim += text;
      }
      input.value = `${initialText}${initialText ? " " : ""}${finalText}${interim}`.slice(0, MAX_PROMPT_LENGTH);
      resizeInput();
    };
    recognition.onerror = (event) => {
      console.error("Voice input failed:", event.error);
      toast(event.error === "not-allowed" ? "Microphone permission was denied." : "Voice input could not be completed.");
    };
    recognition.onend = () => {
      recognition = null;
      micButton.classList.remove("recording");
      micButton.setAttribute("aria-label", "Start voice input");
      recordingLabel.hidden = true;
      updateComposerState();
    };
    recognition.start();
  }

  function deleteConversation(id) {
    const conversation = conversations.find((item) => item.id === id);
    if (!conversation || !window.confirm(`Delete "${conversation.title || "this conversation"}"? This cannot be undone.`)) return;
    if (requestState?.conversationId === id) stopGeneration();
    conversations = conversations.filter((item) => item.id !== id);
    if (activeId === id) activeId = null;
    if (!activeConversation()) {
      messageList.replaceChildren();
      messageList.hidden = true;
      welcomeScreen.hidden = false;
    }
    persist();
    toast("Conversation deleted.");
  }

  function handleHistoryClick(event) {
    const actionButtonElement = event.target.closest("[data-action]");
    if (!actionButtonElement) {
      if (!event.target.closest(".history-menu")) {
        historyList.querySelectorAll(".history-menu:not([hidden])").forEach((menu) => { menu.hidden = true; });
        historyList.querySelectorAll(".history-menu-toggle[aria-expanded=true]").forEach((button) => button.setAttribute("aria-expanded", "false"));
      }
      return;
    }
    const item = actionButtonElement.closest(".history-item");
    const id = item?.dataset.id;
    const action = actionButtonElement.dataset.action;
    if (!item || !id) return;
    if (action === "open") {
      openConversation(id);
    } else if (action === "menu") {
      const menu = $(".history-menu", item);
      const willOpen = menu.hidden;
      historyList.querySelectorAll(".history-menu").forEach((other) => { other.hidden = true; });
      historyList.querySelectorAll(".history-menu-toggle").forEach((button) => button.setAttribute("aria-expanded", "false"));
      menu.hidden = !willOpen;
      actionButtonElement.setAttribute("aria-expanded", String(willOpen));
    } else if (action === "pin") {
      const conversation = conversations.find((entry) => entry.id === id);
      if (conversation) {
        conversation.pinned = !conversation.pinned;
        conversation.updatedAt = Date.now();
        persist();
      }
    } else if (action === "rename") {
      const conversation = conversations.find((entry) => entry.id === id);
      if (!conversation) return;
      renameDialog.dataset.conversationId = id;
      renameInput.value = conversation.title || "";
      renameDialog.showModal();
      renameInput.focus();
    } else if (action === "delete") {
      deleteConversation(id);
    }
  }

  messageList.addEventListener("click", async (event) => {
    const imageButton = event.target.closest("[data-view-attachment]");
    if (imageButton) {
      const conversation = activeConversation();
      const message = conversation?.messages[Number(imageButton.dataset.messageIndex)];
      const attachment = message?.attachments?.[Number(imageButton.dataset.viewAttachment)];
      const source = attachment && imageSource(attachment, true);
      if (source) {
        lightboxImage.src = source;
        lightboxImage.alt = attachment.name;
        lightbox.showModal();
      }
      return;
    }
    const button = event.target.closest("button[data-action]");
    if (!button) return;
    const action = button.dataset.action;
    if (action === "copy-code") {
      const code = button.closest("pre")?.querySelector("code")?.textContent || "";
      try {
        await copyText(code);
        button.textContent = "Copied";
        window.setTimeout(() => { button.textContent = "Copy code"; }, 1200);
      } catch (error) {
        console.error("Could not copy code:", error);
        toast("Could not copy to clipboard.");
      }
      return;
    }
    const conversation = activeConversation();
    const row = button.closest(".message-row");
    const index = Number(row?.dataset.index);
    if (!conversation || !Number.isInteger(index)) return;
    if (action === "edit-message") {
      editMessage(index);
    } else if (action === "regenerate") {
      regenerate(index - 1);
    } else if (action === "copy-message") {
      try {
        await copyText(conversation.messages[index].content);
        button.querySelector("span").textContent = "Copied";
        window.setTimeout(() => {
          if (button.isConnected) button.querySelector("span").textContent = "Copy";
        }, 1200);
        toast("Copied to clipboard.");
      } catch (error) {
        console.error("Could not copy response:", error);
        toast("Could not copy to clipboard.");
      }
    } else if (action === "read-aloud") {
      if (!("speechSynthesis" in window)) {
        toast("Read aloud is not supported in this browser.");
        return;
      }
      if (speechSynthesis.speaking && activeSpeechButton === button) {
        speechSynthesis.cancel();
        button.querySelector("span").textContent = "Read aloud";
        activeSpeechButton = null;
        return;
      }
      speechSynthesis.cancel();
      if (activeSpeechButton?.isConnected) activeSpeechButton.querySelector("span").textContent = "Read aloud";
      activeSpeechButton = button;
      button.querySelector("span").textContent = "Stop reading";
      const utterance = new SpeechSynthesisUtterance(conversation.messages[index].content);
      utterance.onend = utterance.onerror = () => {
        if (activeSpeechButton === button) {
          button.querySelector("span").textContent = "Read aloud";
          activeSpeechButton = null;
        }
      };
      speechSynthesis.speak(utterance);
    }
  });

  function closeAttachmentMenu() {
    attachmentMenu.hidden = true;
    $("#attachment-add").setAttribute("aria-expanded", "false");
  }

  $("#attachment-add").addEventListener("click", () => {
    const opening = attachmentMenu.hidden;
    attachmentMenu.hidden = !opening;
    $("#attachment-add").setAttribute("aria-expanded", String(opening));
  });
  attachmentMenu.addEventListener("click", (event) => {
    const option = event.target.closest("[data-picker]");
    if (!option) return;
    closeAttachmentMenu();
    document.getElementById(option.dataset.picker).click();
  });
  document.addEventListener("pointerdown", (event) => {
    if (!attachmentPicker.contains(event.target)) closeAttachmentMenu();
  });
  for (const picker of document.querySelectorAll(".file-picker")) {
    picker.addEventListener("change", () => {
      const files = Array.from(picker.files || []);
      picker.value = "";
      closeAttachmentMenu();
      handleFiles(files);
    });
  }
  attachmentTray.addEventListener("click", (event) => {
    const removeButton = event.target.closest("[data-remove-attachment]");
    if (!removeButton) return;
    pendingAttachments = pendingAttachments.filter((attachment) => attachment.id !== removeButton.dataset.removeAttachment);
    renderAttachmentPreviews();
  });
  input.addEventListener("paste", (event) => {
    const imageFiles = Array.from(event.clipboardData?.items || [])
      .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
      .map((item) => item.getAsFile())
      .filter(Boolean)
      .map((file) => file.name ? file : new File([file], `pasted-image-${Date.now()}.png`, { type: file.type }));
    if (!imageFiles.length) return;
    event.preventDefault();
    closeAttachmentMenu();
    handleFiles(imageFiles);
  });

  function hasDraggedFiles(event) {
    return Array.from(event.dataTransfer?.types || []).includes("Files");
  }
  chatMain.addEventListener("dragenter", (event) => {
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    dragDepth += 1;
    dropOverlay.hidden = false;
  });
  chatMain.addEventListener("dragover", (event) => {
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
  });
  chatMain.addEventListener("dragleave", (event) => {
    if (!hasDraggedFiles(event)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) dropOverlay.hidden = true;
  });
  chatMain.addEventListener("drop", (event) => {
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    dragDepth = 0;
    dropOverlay.hidden = true;
    closeAttachmentMenu();
    handleFiles(event.dataTransfer.files);
  });
  $("#lightbox-close").addEventListener("click", () => lightbox.close());
  lightbox.addEventListener("click", (event) => {
    if (event.target === lightbox) lightbox.close();
  });
  lightbox.addEventListener("close", () => { lightboxImage.removeAttribute("src"); });

  $("#new-chat").addEventListener("click", newChat);
  loginForm.addEventListener("submit", (event) => {
    event.preventDefault();
    if (otpStep.hidden) sendOtp();
    else verifyOtp();
  });
  loginEmail.addEventListener("input", clearLoginMessages);
  otpCode.addEventListener("input", () => {
    otpCode.value = otpCode.value.replace(/\D/g, "").slice(0, 6);
    clearLoginMessages();
  });
  resendOtpButton.addEventListener("click", () => sendOtp(true));
  changeEmailButton.addEventListener("click", () => {
    pendingEmail = "";
    otpCode.value = "";
    otpStep.hidden = true;
    emailStep.hidden = false;
    clearLoginMessages();
    loginEmail.focus();
  });
  $("#logout").addEventListener("click", logout);
  $("#brand-link").addEventListener("click", (event) => {
    event.preventDefault();
    newChat();
  });
  $("#sidebar-toggle").addEventListener("click", toggleSidebar);
  $("#sidebar-close").addEventListener("click", closeSidebar);
  sidebarBackdrop.addEventListener("click", closeSidebar);
  historyList.addEventListener("click", handleHistoryClick);
  searchInput.addEventListener("input", renderHistory);
  $("#clear-chats").addEventListener("click", () => {
    if (!conversations.length) {
      toast("There are no saved conversations.");
      return;
    }
    if (!window.confirm("Clear all saved conversations? This cannot be undone.")) return;
    if (requestState) stopGeneration();
    conversations = [];
    activeId = null;
    renderConversation();
    persist();
    toast("All conversations deleted.");
  });

  $("#rename-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const conversation = conversations.find((item) => item.id === renameDialog.dataset.conversationId);
    const title = renameInput.value.trim();
    if (!conversation || !title) return;
    conversation.title = title.slice(0, 60);
    conversation.customTitle = true;
    conversation.updatedAt = Date.now();
    persist();
    renameDialog.close();
    toast("Conversation renamed.");
  });
  $("#rename-cancel").addEventListener("click", () => renameDialog.close());
  themeButton.addEventListener("click", toggleTheme);
  authThemeButton.addEventListener("click", toggleTheme);
  exportButton.addEventListener("click", exportConversation);
  micButton.addEventListener("click", startVoiceInput);
  $("#scroll-bottom").addEventListener("click", scrollToLatest);
  chatMain.addEventListener("scroll", updateScrollButton, { passive: true });
  input.addEventListener("input", resizeInput);
  composer.addEventListener("submit", (event) => {
    event.preventDefault();
    if (requestState) stopGeneration();
    else sendPrompt(input.value, pendingAttachments);
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      if (!requestState && input.value.trim()) composer.requestSubmit();
    }
  });
  $("#suggestions").addEventListener("click", (event) => {
    const card = event.target.closest(".suggestion-card");
    const prompt = card?.dataset.prompt;
    if (prompt) sendPrompt(prompt);
  });
  document.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      newChat();
    } else if (event.key === "/" && !event.ctrlKey && !event.metaKey &&
      !["INPUT", "TEXTAREA"].includes(document.activeElement.tagName) &&
      !renameDialog.open) {
      event.preventDefault();
      searchInput.focus();
    } else if (event.key === "Escape" && !attachmentMenu.hidden) {
      closeAttachmentMenu();
    } else if (event.key === "Escape" && workspace.classList.contains("sidebar-open")) {
      closeSidebar();
    }
  });

  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  micButton.hidden = !SpeechRecognition;
  initializeAuthentication();
})();