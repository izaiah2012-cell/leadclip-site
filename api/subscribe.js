// LeadClip server: "Get product updates" sign-up (Vercel Function)
// POST /api/subscribe { email, consent: true, source }
// Stores each subscriber in Redis with the time and wording they agreed to,
// so there's a record of consent. Nothing is emailed from here.
//   updates:subscribers  -> set of emails
//   updates:sub:<email>  -> hash { email, consentAt, consentText, source }

const { redis, cors } = require("./_lib");

const CONSENT_TEXT = "Email me occasional LeadClip product updates. Unsubscribe any time.";
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,24}$/i;

module.exports = async function handler(req, res) {
  cors(req, res);
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method === "GET") {
    // Only the number of subscribers, never the addresses
    try { return res.status(200).json({ count: Number(await redis("SCARD", "updates:subscribers")) || 0 }); }
    catch { return res.status(500).json({ error: "Unavailable." }); }
  }
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed." });

  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = {}; } }
  body = body || {};

  // Hidden field that people never fill in; bots usually do
  if (body.website) return res.status(200).json({ ok: true });

  const email = String(body.email || "").trim().toLowerCase();
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: "Please enter a valid email address." });
  if (body.consent !== true) return res.status(400).json({ error: "Please tick the box to agree to updates." });
  const source = String(body.source || "website").replace(/[^a-z0-9_-]/gi, "").slice(0, 40) || "website";

  try {
    // Simple limit: 5 sign-ups per hour from one address
    const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "unknown";
    const rlKey = `updates:rl:${ip}`;
    const hits = await redis("INCR", rlKey);
    if (hits === 1) await redis("EXPIRE", rlKey, 3600);
    if (hits > 5) return res.status(429).json({ error: "Too many sign-ups. Please try again later." });

    const added = await redis("SADD", "updates:subscribers", email);
    if (added === 1) {
      await redis("HSET", `updates:sub:${email}`,
        "email", email,
        "consentAt", new Date().toISOString(),
        "consentText", CONSENT_TEXT,
        "source", source);
    }
    return res.status(200).json({ ok: true, already: added !== 1 });
  } catch (e) {
    return res.status(500).json({ error: "Couldn't save your email right now. Please try again." });
  }
};
