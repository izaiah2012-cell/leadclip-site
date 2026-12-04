// LeadClip server: anonymous one-tap feedback from the extension popup (Vercel Function)
// POST /api/feedback { q: "usecase", a: "recruiting" | "sales" | "founder" | "other", v: "1.6.1" }
//   -> adds 1 to the count for that answer. No email, account or IP is stored.
// GET  /api/feedback -> the totals, e.g. { usecase: { recruiting: 4, sales: 7, ... } }
//
//   feedback:usecase  -> hash { recruiting, sales, founder, other }

const { redis, cors } = require("./_lib");

const QUESTIONS = { usecase: ["recruiting", "sales", "founder", "other"] };

module.exports = async function handler(req, res) {
  cors(req, res);
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "OPTIONS") return res.status(204).end();

  try {
    if (req.method === "GET") {
      const out = {};
      for (const q of Object.keys(QUESTIONS)) {
        const flat = (await redis("HGETALL", `feedback:${q}`)) || [];
        const counts = Object.fromEntries(QUESTIONS[q].map((a) => [a, 0]));
        for (let i = 0; i < flat.length; i += 2) counts[flat[i]] = Number(flat[i + 1]) || 0;
        out[q] = counts;
      }
      return res.status(200).json(out);
    }
    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed." });

    let body = req.body;
    if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = {}; } }
    body = body || {};
    const q = String(body.q || "");
    const a = String(body.a || "");
    if (!QUESTIONS[q] || !QUESTIONS[q].includes(a)) return res.status(400).json({ error: "Unknown answer." });

    // Limit: 3 answers per hour from one address (the address itself is only kept for that hour)
    const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "unknown";
    const rlKey = `feedback:rl:${ip}`;
    const hits = await redis("INCR", rlKey);
    if (hits === 1) await redis("EXPIRE", rlKey, 3600);
    if (hits > 3) return res.status(429).json({ error: "Thanks, already counted." });

    await redis("HINCRBY", `feedback:${q}`, a, 1);
    return res.status(200).json({ ok: true });
  } catch (e) {
    return res.status(500).json({ error: "Couldn't save that right now." });
  }
};
