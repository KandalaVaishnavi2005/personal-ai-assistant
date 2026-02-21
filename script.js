const API_BASE = 'http://localhost:5000/api';

let currentModule = 'general';
let isProcessing = false;
let userToken = localStorage.getItem('userToken');
let username = localStorage.getItem('username') || 'User';
let isDarkMode = localStorage.getItem('theme') === 'dark';
let chatHistories = JSON.parse(localStorage.getItem('chatHistories')) || {};

// ─── Elements ───────────────────────────────────────────────────────────────
const authModal = document.getElementById('authModal');
const authTitle = document.getElementById('authTitle');
const authBtn = document.getElementById('authBtn');
const authSwitch = document.getElementById('authSwitch');
const authError = document.getElementById('authError');
const emailInput = document.getElementById('emailInput');
const passwordInput = document.getElementById('passwordInput');
const layout = document.getElementById('layout');
const moduleTitle = document.getElementById('moduleTitle');
const modelBadge = document.getElementById('modelBadge');
const chatHistory = document.getElementById('chatHistory');
const userInput = document.getElementById('userInput');
const sendBtn = document.getElementById('sendBtn');
const fileInput = document.getElementById('fileInput');
const uploadBtn = document.getElementById('uploadBtn');
const uploadStatus = document.getElementById('uploadStatus');
const fileNameDisplay = document.getElementById('fileNameDisplay');
const fileSizeDisplay = document.getElementById('fileSizeDisplay');

// ─── File name preview (restored) ───────────────────────────────────────────
fileInput.addEventListener('change', () => {
  const file = fileInput.files[0];
  if (file) {
    fileNameDisplay.textContent = file.name;
    fileNameDisplay.style.fontWeight = '500';
    fileNameDisplay.style.color = 'var(--accent)';
    const sizeKB = (file.size / 1024).toFixed(1);
    fileSizeDisplay.textContent = `${sizeKB} KB`;
    fileSizeDisplay.style.display = 'block';
  } else {
    fileNameDisplay.textContent = 'Choose file…';
    fileNameDisplay.style.fontWeight = 'normal';
    fileNameDisplay.style.color = '';
    fileSizeDisplay.style.display = 'none';
  }
});

// Show auth modal if no token
if (!userToken) {
  authModal.style.display = 'flex';
  layout.style.display = 'none';
} else {
  authModal.style.display = 'none';
  layout.style.display = 'grid';
  loadHistory(currentModule);
  detectModel();
}

// ─── Auth ───────────────────────────────────────────────────────────────────
let isSignup = false;

function switchAuthMode() {
  isSignup = !isSignup;
  authTitle.textContent = isSignup ? 'Signup' : 'Login';
  authBtn.textContent = isSignup ? 'Signup' : 'Login';
  authSwitch.innerHTML = isSignup 
    ? 'Have an account? <span onclick="switchAuthMode()">Login</span>'
    : 'Don\'t have an account? <span onclick="switchAuthMode()">Signup</span>';
}

authBtn.addEventListener('click', async () => {
  const email = emailInput.value.trim();
  const password = passwordInput.value.trim();
  if (!email || !password) return authError.textContent = 'Fields required';

  try {
    const endpoint = isSignup ? '/signup' : '/login';
    const res = await fetch(`${API_BASE}${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password })
    });
    const data = await res.json();
    if (data.success) {
      localStorage.setItem('userToken', data.token);

      const namePart = email.split('@')[0];
      const niceName = namePart.split(/[\._-]/).map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');

      localStorage.setItem('username', niceName || 'User');
      localStorage.setItem('email', email);

      userToken = data.token;
      username = niceName || 'User';

      authModal.style.display = 'none';
      layout.style.display = 'grid';
      loadHistory(currentModule);
      detectModel();
    } else {
      authError.textContent = data.error;
    }
  } catch (err) {
    authError.textContent = 'Network error';
  }
});

// ─── Logout ────────────────────────────────────────────────────────────────
document.getElementById('logoutBtn')?.addEventListener('click', () => {
  localStorage.removeItem('userToken');
  localStorage.removeItem('username');
  localStorage.removeItem('email');
  localStorage.removeItem('chatHistories');
  window.location.href = 'login.html';
});

// ─── Model detection ────────────────────────────────────────────────────────
async function detectModel() {
  if (!userToken || !modelBadge) return;
  try {
    const res = await fetch(`${API_BASE}/chat`, {
      method: 'POST',
      headers: { 
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${userToken}`
      },
      body: JSON.stringify({ message: "model-info", module: "general" })
    });
    const data = await res.json();
    if (data.success) {
      if (data.response?.toLowerCase().includes('groq')) {
        modelBadge.textContent = 'Powered by Groq • Llama 3.1 8B';
        modelBadge.style.background = 'rgba(99,102,241,0.2)';
      } else {
        modelBadge.textContent = 'Local Ollama';
        modelBadge.style.background = 'rgba(52,211,153,0.2)';
      }
    }
  } catch {
    modelBadge.textContent = 'Model: unknown';
  }
}

// ─── Theme toggle ───────────────────────────────────────────────────────────
function toggleTheme() {
  isDarkMode = !isDarkMode;
  document.body.classList.toggle('dark', isDarkMode);
  localStorage.setItem('theme', isDarkMode ? 'dark' : 'light');
}
if (isDarkMode) document.body.classList.add('dark');

// ─── Module switching ───────────────────────────────────────────────────────
document.querySelectorAll('.module-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelector('.module-btn.active')?.classList.remove('active');
    btn.classList.add('active');
    currentModule = btn.dataset.module;
    moduleTitle.textContent = `${currentModule.charAt(0).toUpperCase() + currentModule.slice(1)} Assistant`;
    loadHistory(currentModule);
  });
});

// ─── Chat history management ────────────────────────────────────────────────
function loadHistory(module) {
  chatHistories[module] = chatHistories[module] || [];
  chatHistory.innerHTML = '';
  const history = chatHistories[module];
  history.forEach(msg => addMessage(msg.role, msg.content));
}

function saveHistory() {
  localStorage.setItem('chatHistories', JSON.stringify(chatHistories));
}

function newChat() {
  chatHistories[currentModule] = [];
  saveHistory();
  chatHistory.innerHTML = '';
}

function newThread() {
  newChat();
}

// ─── Send message ───────────────────────────────────────────────────────────
async function sendMessage() {
  if (isProcessing || !userToken) return;
  const text = userInput.value.trim();
  if (!text) return;

  isProcessing = true;
  sendBtn.disabled = true;
  userInput.disabled = true;

  addMessage('user', text);
  chatHistories[currentModule].push({ role: 'user', content: text });
  saveHistory();

  userInput.value = '';
  userInput.style.height = '52px';

  const loadingEl = addLoading();

  try {
    const res = await fetch(`${API_BASE}/chat`, {
      method: 'POST',
      headers: { 
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${userToken}`,
        'X-Username': username
      },
     body: JSON.stringify({ 
  message: text, 
  module: currentModule,
  history: chatHistories[currentModule] || []   // ← add this
})
    });
    const data = await res.json();
    loadingEl.remove();

    if (data.success) {
      addMessage('ai', data.response);
      chatHistories[currentModule].push({ role: 'ai', content: data.response });
      saveHistory();
    } else {
      addMessage('ai', `Error: ${data.error || 'Unknown error'}`);
    }
  } catch (err) {
    loadingEl.remove();
    addMessage('ai', 'Network error');
  }

  isProcessing = false;
  sendBtn.disabled = false;
  userInput.disabled = false;
  userInput.focus();
}

sendBtn.addEventListener('click', sendMessage);
userInput.addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendMessage();
  }
});

// ─── Upload ─────────────────────────────────────────────────────────────────
uploadBtn.addEventListener('click', async () => {
  const file = fileInput.files[0];
  if (!file || !userToken) return uploadStatus.textContent = 'Select file or login';

  uploadStatus.textContent = 'Uploading...';
  uploadBtn.disabled = true;

  const formData = new FormData();
  formData.append('file', file);

  try {
    const res = await fetch(`${API_BASE}/upload`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${userToken}` },
      body: formData
    });
    const data = await res.json();
    uploadStatus.textContent = data.success ? 'Uploaded!' : 'Failed';

    if (data.success) {
      fileInput.value = '';
      fileNameDisplay.textContent = 'Choose file…';
      fileNameDisplay.style.fontWeight = 'normal';
      fileNameDisplay.style.color = '';
      fileSizeDisplay.textContent = '';
      fileSizeDisplay.style.display = 'none';
    }
  } catch {
    uploadStatus.textContent = 'Error';
  }

  uploadBtn.disabled = false;
});

// ─── Helpers ────────────────────────────────────────────────────────────────
function addMessage(role, content) {
  const div = document.createElement('div');
  div.className = `message ${role}`;
  div.textContent = content;
  chatHistory.appendChild(div);
  chatHistory.scrollTop = chatHistory.scrollHeight;
}

function addLoading() {
  const div = document.createElement('div');
  div.className = 'message ai loading';
  div.textContent = 'Thinking...';
  chatHistory.appendChild(div);
  chatHistory.scrollTop = chatHistory.scrollHeight;
  return div;
}

// Initial focus
userInput.focus();