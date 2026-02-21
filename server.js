const express = require('express');
const multer = require('multer');
const { OpenAI } = require('openai');
const dotenv = require('dotenv');
const { Pinecone } = require('@pinecone-database/pinecone');
const fetch = require('node-fetch');
const cors = require('cors');
const { exec } = require('child_process');
const path = require('path');
const fs = require('fs/promises');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');

dotenv.config();

const app = express();
const upload = multer({ dest: 'uploads/' });

app.use(cors());
app.use(express.json());

// ─── File to store users persistently ───────────────────────────────────────
const USERS_FILE = path.join(__dirname, 'users.json');

// Load users from file (or create empty if not exists)
let users = [];
async function loadUsers() {
  try {
    const data = await fs.readFile(USERS_FILE, 'utf-8');
    users = JSON.parse(data);
  } catch (err) {
    if (err.code === 'ENOENT') {
      users = [];
      await fs.writeFile(USERS_FILE, JSON.stringify(users, null, 2));
    } else {
      console.error('Error loading users:', err);
    }
  }
}

// Save users to file
async function saveUsers() {
  try {
    await fs.writeFile(USERS_FILE, JSON.stringify(users, null, 2));
  } catch (err) {
    console.error('Error saving users:', err);
  }
}

// Load users when server starts
loadUsers();

// ─── AI Client factory ──────────────────────────────────────────────────────
function createAIClient() {
  const isGroq = (process.env.DEFAULT_PROVIDER || 'groq').toLowerCase() === 'groq';
  return new OpenAI({
    baseURL: isGroq ? 'https://api.groq.com/openai/v1' : `${process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434'}/v1`,
    apiKey: isGroq ? process.env.GROQ_API_KEY : 'ollama',
  });
}

// ─── Auth middleware ────────────────────────────────────────────────────────
function authMiddleware(req, res, next) {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'No token' });
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    req.userId = decoded.userId;
    next();
  } catch (err) {
    res.status(401).json({ error: 'Invalid token' });
  }
}

// ─── Signup ─────────────────────────────────────────────────────────────────
app.post('/api/signup', async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) return res.status(400).json({ error: 'Email and password required' });

  // Check if user already exists in file
  if (users.find(u => u.email === email)) {
    return res.status(400).json({ error: 'User already exists' });
  }

  const passwordHash = await bcrypt.hash(password, 10);
  const user = { id: users.length + 1, email, passwordHash };
  users.push(user);

  // Save to file
  await saveUsers();

  const token = jwt.sign({ userId: user.id }, process.env.JWT_SECRET, { expiresIn: '1d' });
  res.json({ success: true, token });
});

// ─── Login ──────────────────────────────────────────────────────────────────
app.post('/api/login', async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) return res.status(400).json({ error: 'Email and password required' });

  const user = users.find(u => u.email === email);
  if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  const token = jwt.sign({ userId: user.id }, process.env.JWT_SECRET, { expiresIn: '1d' });
  res.json({ success: true, token });
});

// ─── Upload ─────────────────────────────────────────────────────────────────
app.post('/api/upload', authMiddleware, upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ success: false, error: 'No file uploaded' });

    const content = await fs.readFile(req.file.path, 'utf-8');
    if (!content.trim()) {
      await fs.unlink(req.file.path);
      return res.status(400).json({ success: false, error: 'File is empty' });
    }

    await fs.unlink(req.file.path).catch(() => {});
    res.json({ success: true, message: 'File received (memory feature disabled)' });
  } catch (err) {
    console.error('Upload error:', err.message);
    res.status(500).json({ success: false, error: 'Server error during upload' });
  }
});

// ─── Chat ───────────────────────────────────────────────────────────────────
app.post('/api/chat', authMiddleware, async (req, res) => {
  const { message, module = 'general' } = req.body;

  if (!message?.trim()) {
    return res.status(400).json({ success: false, error: 'Message required' });
  }

  // Special case: model info request
  if (message === "model-info") {
    const provider = (process.env.DEFAULT_PROVIDER || 'groq').toLowerCase();
    return res.json({ 
      success: true, 
      response: `Using ${provider === 'groq' ? 'GROQ' : 'OLLAMA'}` 
    });
  }

  try {
    const ai = createAIClient();
    let context = '';

    let responseText;

    if ((process.env.DEFAULT_PROVIDER || '').toLowerCase() === 'ollama') {
      const cmd = `python "${path.join(__dirname, '..', 'python', 'ollama_chat.py')}" "${message.replace(/"/g, '\\"')}" "${context.replace(/"/g, '\\"')}" "${module}"`;
      responseText = await new Promise((resolve, reject) => {
        exec(cmd, { timeout: 60000 }, (err, stdout, stderr) => {
          if (err) return reject(err);
          if (stderr) console.warn('Ollama stderr:', stderr);
          resolve(stdout.trim() || 'No response from Ollama');
        });
      });
    } else {
      const completion = await ai.chat.completions.create({
        model: process.env.DEFAULT_MODEL || 'llama-3.1-8b-instant',
        temperature: 0.7,
        max_tokens: 1200,
        messages: [
          { role: 'system', content: `You are a kind, concise assistant for ${module}. Use context: ${context || '(none)'}` },
          { role: 'user', content: message }
        ],
      });
      responseText = completion.choices?.[0]?.message?.content || 'No response generated';
    }

    res.json({ success: true, response: responseText });
  } catch (err) {
    console.error('Chat route error:', err.message, err.stack);
    res.status(500).json({ 
      success: false, 
      error: 'Failed to generate response. Please try again.' 
    });
  }
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
  console.log(`Backend running on port ${PORT}`);
});