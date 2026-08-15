import express, { Request, Response, NextFunction } from 'express';
import path from 'path';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { GoogleGenAI } from '@google/genai';
import dotenv from 'dotenv';

// Load environment variables from .env
dotenv.config();

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

// Disable x-powered-by header
app.disable('x-powered-by');

// Trust proxy for rate limiting behind Cloud Run / Nginx reverse proxies
app.set('trust proxy', 1);

// Security Headers using Helmet (configured to allow AI Studio iframe preview embedding)
app.use(
  helmet({
    frameguard: false, // Must be disabled so AI Studio iframe preview can display the app
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: [
          "'self'",
          "'unsafe-inline'", // Required for Vite / React dev scripts
          "'unsafe-eval'", // Required for Three.js shaders & Canvas execution
        ],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
        imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
        connectSrc: ["'self'", 'https:', 'wss:', 'ws:'],
        workerSrc: ["'self'", 'blob:'],
        objectSrc: ["'none'"],
        frameAncestors: ['*'], // Allow embedding in AI Studio preview iframe
        upgradeInsecureRequests: IS_PROD ? [] : null,
      },
    },
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  })
);

// Body parser middleware with payload size limit
app.use(express.json({ limit: '100kb' }));
app.use(express.urlencoded({ extended: true, limit: '100kb' }));

// Global Rate Limiter for general endpoints (100 requests per 15 minutes)
const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    status: 'error',
    message: 'Too many requests from this IP address. Please try again after 15 minutes.',
  },
});

// Strict Rate Limiter for API endpoints (20 requests per 15 minutes)
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    status: 'error',
    message: 'API rate limit exceeded. Please wait a few minutes before submitting again.',
  },
});

app.use('/api/', globalLimiter);

// ----------------------------------------------------
// SECURE BACKEND API ROUTES
// ----------------------------------------------------

// Health Check API Endpoint
app.get('/api/health', (req: Request, res: Response) => {
  res.status(200).json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    environment: process.env.NODE_ENV || 'development',
  });
});

// 1. Secure Contact Form Endpoint (with input validation & sanitization)
app.post('/api/contact', apiLimiter, (req: Request, res: Response) => {
  try {
    const { fullName, email, phone, subject, message } = req.body || {};

    // Validate presence and type
    if (
      !fullName || typeof fullName !== 'string' ||
      !email || typeof email !== 'string' ||
      !phone || typeof phone !== 'string' ||
      !subject || typeof subject !== 'string' ||
      !message || typeof message !== 'string'
    ) {
      return res.status(400).json({
        status: 'error',
        message: 'Invalid request payload. All fields are required and must be valid strings.',
      });
    }

    // Input Length Constraints
    if (fullName.trim().length < 2 || fullName.length > 100) {
      return res.status(400).json({ status: 'error', message: 'Full name must be between 2 and 100 characters.' });
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email.trim())) {
      return res.status(400).json({ status: 'error', message: 'Please provide a valid email address.' });
    }

    if (phone.trim().length < 8 || phone.trim().length > 20) {
      return res.status(400).json({ status: 'error', message: 'Phone number must be between 8 and 20 digits.' });
    }

    if (subject.trim().length < 2 || subject.length > 150) {
      return res.status(400).json({ status: 'error', message: 'Subject must be between 2 and 150 characters.' });
    }

    if (message.trim().length < 10 || message.length > 2000) {
      return res.status(400).json({ status: 'error', message: 'Message must be between 10 and 2000 characters.' });
    }

    // Sanitized values ready for storage or notification
    const sanitizedData = {
      fullName: fullName.trim().replace(/</g, '&lt;').replace(/>/g, '&gt;'),
      email: email.trim().toLowerCase(),
      phone: phone.trim().replace(/[^\d+()\s-]/g, ''),
      subject: subject.trim().replace(/</g, '&lt;').replace(/>/g, '&gt;'),
      message: message.trim().replace(/</g, '&lt;').replace(/>/g, '&gt;'),
      receivedAt: new Date().toISOString(),
    };

    console.log('[SECURE CONTACT SUBMISSION RECEIVED]:', {
      name: sanitizedData.fullName,
      email: sanitizedData.email,
      subject: sanitizedData.subject,
    });

    return res.status(200).json({
      status: 'success',
      message: 'Thank you! Your message has been securely submitted. Our team will contact you shortly.',
    });
  } catch (error) {
    console.error('Error handling contact form submission:', error);
    return res.status(500).json({
      status: 'error',
      message: 'An internal server error occurred while processing your request.',
    });
  }
});

// 2. Secure Live Chat Inquiry Endpoint
app.post('/api/chat/inquiry', apiLimiter, (req: Request, res: Response) => {
  try {
    const { name, contactInfo, message } = req.body || {};

    if (!name || typeof name !== 'string' || !contactInfo || typeof contactInfo !== 'string') {
      return res.status(400).json({
        status: 'error',
        message: 'Name and contact info are required.',
      });
    }

    if (name.trim().length < 2 || name.length > 100) {
      return res.status(400).json({ status: 'error', message: 'Name must be between 2 and 100 characters.' });
    }

    if (contactInfo.trim().length < 5 || contactInfo.length > 150) {
      return res.status(400).json({ status: 'error', message: 'Contact info must be between 5 and 150 characters.' });
    }

    console.log('[SECURE LIVE CHAT INQUIRY RECEIVED]:', {
      name: name.trim(),
      contactInfo: contactInfo.trim(),
      messageSnippet: typeof message === 'string' ? message.substring(0, 100) : '',
    });

    return res.status(200).json({
      status: 'success',
      message: 'Inquiry received successfully.',
    });
  } catch (error) {
    console.error('Error in live chat inquiry API:', error);
    return res.status(500).json({
      status: 'error',
      message: 'An error occurred while submitting your chat inquiry.',
    });
  }
});

// 3. Server-side Proxy for Gemini AI (Keys remain strictly server-side)
app.post('/api/ai/consult', apiLimiter, async (req: Request, res: Response) => {
  try {
    const { prompt, language } = req.body || {};

    if (!prompt || typeof prompt !== 'string' || prompt.trim().length === 0) {
      return res.status(400).json({
        status: 'error',
        message: 'Prompt string is required.',
      });
    }

    if (prompt.length > 1000) {
      return res.status(400).json({
        status: 'error',
        message: 'Prompt exceeds maximum limit of 1000 characters.',
      });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      console.warn('GEMINI_API_KEY is not configured on the server environment.');
      return res.status(503).json({
        status: 'error',
        message: 'AI Service is temporarily unavailable (API Key not configured on server).',
      });
    }

    // Initialize Gemini AI securely on server side
    const ai = new GoogleGenAI({ apiKey });
    const isTamil = language === 'ta';

    const systemInstruction = isTamil
      ? 'நீங்கள் வாணி இன்ஃபோடெக் நிறுவனத்தின் உதவி ஐஏ மென்பொருள் பொறியாளர் ஆலோசகர். வாடிக்கையாளரின் கேள்விக்கு சுருக்கமாகவும், தொழில்முறையாகவும் தமிழ் மொழியில் பதிலளிக்கவும்.'
      : 'You are the AI IT Solutions Consultant for Vani Infotech (Coimbatore). Answer project and technology inquiries concisely, professionally, and clearly.';

    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: prompt,
      config: {
        systemInstruction,
        temperature: 0.7,
        maxOutputTokens: 300,
      },
    });

    return res.status(200).json({
      status: 'success',
      text: response.text || '',
    });
  } catch (error) {
    console.error('Error calling Gemini AI API server-side:', error);
    return res.status(500).json({
      status: 'error',
      message: 'Failed to process AI consultation request.',
    });
  }
});

// Serve Vite Static Frontend in Production / Middleware Mode
async function startServer() {
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  // Global Error Handler Middleware
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[SERVER UNHANDLED ERROR]:', err.message);
    res.status(500).json({
      status: 'error',
      message: 'An internal server error occurred.',
    });
  });

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[SECURE SERVER READY] Running on http://0.0.0.0:${PORT} in ${process.env.NODE_ENV || 'development'} mode.`);
  });
}

startServer();
