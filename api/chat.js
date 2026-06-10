// Vercel Serverless Function: Groq API 프록시
// 클라이언트가 Groq API 키를 직접 들고 있지 않도록 서버 쪽에서 요청을 중계한다.

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*")
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS")
  res.setHeader("Access-Control-Allow-Headers", "Content-Type")

  if (req.method === "OPTIONS") {
    res.status(204).end()
    return
  }
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" })
    return
  }

  try {
    const groqRes = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${process.env.VITE_GROQ_API_KEY}`
      },
      body: JSON.stringify(req.body)
    })
    const data = await groqRes.json()
    res.status(groqRes.status).json(data)
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
}
