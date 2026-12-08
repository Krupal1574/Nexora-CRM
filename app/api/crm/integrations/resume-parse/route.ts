import { NextRequest, NextResponse } from "next/server";
import { getVerifiedActiveSession } from "@/lib/crm/auth-server";

export const dynamic = "force-dynamic";

export interface ParsedResumeProfile {
  name: string;
  email: string;
  phone: string;
  linkedin: string;
  location: string;
  role: string;
  technology: string;
  experience: string;
  visaStatus: string;
  skills: string[];
  summary: string;
}

const RESUME_PROMPT = `Extract structured candidate details from the provided resume into a single JSON object with these exact string/array fields:
{
  "name": "Full Name",
  "email": "email@example.com or empty string",
  "phone": "phone number or empty string",
  "linkedin": "LinkedIn URL or empty string",
  "location": "City, State or Country (default USA if unclear)",
  "role": "Primary job title e.g. Full Stack Engineer",
  "technology": "Primary tech stack / domain e.g. React / Node.js",
  "experience": "Total years e.g. 6 yrs",
  "visaStatus": "Visa or work auth if mentioned e.g. H1B, OPT, Green Card, US Citizen, or empty string",
  "skills": ["Top", "Skills", "Up", "To", "12"],
  "summary": "2-sentence concise recruiter summary"
}
Return ONLY valid JSON without markdown code fences.`;

function normalizeParsed(raw: any): ParsedResumeProfile {
  const skills = Array.isArray(raw?.skills)
    ? raw.skills.map((s: unknown) => String(s).trim()).filter(Boolean).slice(0, 12)
    : [];
  return {
    name: String(raw?.name || "").trim(),
    email: String(raw?.email || "").trim(),
    phone: String(raw?.phone || "").trim(),
    linkedin: String(raw?.linkedin || "").trim(),
    location: String(raw?.location || "USA").trim() || "USA",
    role: String(raw?.role || "").trim(),
    technology: String(raw?.technology || raw?.role || "").trim(),
    experience: String(raw?.experience || "").trim(),
    visaStatus: String(raw?.visaStatus || "").trim(),
    skills,
    summary: String(raw?.summary || "").trim(),
  };
}

function parseJsonFromModel(text: string): any {
  const cleaned = text
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```$/i, "")
    .trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start >= 0 && end > start) {
    return JSON.parse(cleaned.slice(start, end + 1));
  }
  return JSON.parse(cleaned);
}

const KNOWN_SKILLS = [
  "React", "Next.js", "TypeScript", "JavaScript", "Node.js", "Python", "Java", "Go",
  "AWS", "Azure", "GCP", "Kubernetes", "Docker", "Terraform", "PostgreSQL", "MySQL",
  "MongoDB", "GraphQL", "REST", "SQL", "Snowflake", "Spark", "Kafka", "DevOps",
  "CI/CD", "Angular", "Vue", "C#", ".NET", "Spring Boot", "Machine Learning", "AI",
];

function extractWithRegex(text: string): ParsedResumeProfile {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const emailMatch = text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  const phoneMatch = text.match(/(?:\+?\d{1,3}[-.\s]?)?(?:\(?\d{3}\)?[-.\s]?)\d{3}[-.\s]?\d{4}/);
  const linkedinMatch = text.match(/https?:\/\/(?:www\.)?linkedin\.com\/in\/[^\s,;)]+/i);
  const expMatch = text.match(/(\d{1,2})\+?\s*(?:years?|yrs?)\s*(?:of)?\s*(?:experience)?/i);

  let visaStatus = "";
  if (/\bH-?1B\b/i.test(text)) visaStatus = "H1B";
  else if (/\b(?:STEM\s*)?OPT\b|\bCPT\b/i.test(text)) visaStatus = "OPT / CPT";
  else if (/\bgreen\s*card\b|\bGC\b|\bpermanent\s+resident\b/i.test(text)) visaStatus = "Green Card";
  else if (/\bUS\s*Citizen\b|\bUSC\b/i.test(text)) visaStatus = "US Citizen";

  const lower = text.toLowerCase();
  const matchedSkills = KNOWN_SKILLS.filter((s) => lower.includes(s.toLowerCase())).slice(0, 12);

  const candidateName =
    lines.find(
      (l) =>
        l.length >= 3 &&
        l.length <= 50 &&
        !l.includes("@") &&
        !l.startsWith("http") &&
        !/resume|curriculum vitae|summary|experience|education|skills/i.test(l)
    ) || "Parsed Candidate";

  return {
    name: candidateName,
    email: emailMatch ? emailMatch[0] : "",
    phone: phoneMatch ? phoneMatch[0].trim() : "",
    linkedin: linkedinMatch ? linkedinMatch[0] : "",
    location: /\bindia|bangalore|bengaluru|hyderabad|pune|mumbai|delhi\b/i.test(text) ? "India" : "USA",
    role: matchedSkills.length > 0 ? `${matchedSkills[0]} Engineer` : "Software Engineer",
    technology: matchedSkills.slice(0, 3).join(", ") || "Technology",
    experience: expMatch ? `${expMatch[1]} yrs` : "",
    visaStatus,
    skills: matchedSkills,
    summary: lines.slice(1, 4).join(" ").slice(0, 260),
  };
}

async function parseWithGemini(params: {
  text?: string;
  fileBase64?: string;
  mimeType?: string;
}): Promise<{ parsed: ParsedResumeProfile; engine: string } | null> {
  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  if (!apiKey) return null;

  const parts: any[] = [{ text: RESUME_PROMPT }];
  if (params.fileBase64 && params.mimeType) {
    parts.push({
      inlineData: {
        mimeType: params.mimeType,
        data: params.fileBase64,
      },
    });
  }
  if (params.text?.trim()) {
    parts.push({ text: `\n\nRESUME CONTENT:\n${params.text.slice(0, 24000)}` });
  }

  for (const model of ["gemini-2.5-flash", "gemini-2.0-flash"]) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ role: "user", parts }],
            generationConfig: {
              temperature: 0.1,
              responseMimeType: "application/json",
            },
          }),
        }
      );
      if (!res.ok) continue;
      const json = await res.json();
      const rawText = json?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!rawText) continue;
      const obj = parseJsonFromModel(rawText);
      return { parsed: normalizeParsed(obj), engine: `Gemini (${model})` };
    } catch {
      // try next model
    }
  }
  return null;
}

async function parseWithGroq(text: string): Promise<{ parsed: ParsedResumeProfile; engine: string } | null> {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey || !text.trim()) return null;

  try {
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "llama-3.3-70b-versatile",
        temperature: 0.1,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: RESUME_PROMPT },
          { role: "user", content: text.slice(0, 20000) },
        ],
      }),
    });
    if (!res.ok) return null;
    const json = await res.json();
    const rawText = json?.choices?.[0]?.message?.content;
    if (!rawText) return null;
    const obj = parseJsonFromModel(rawText);
    return { parsed: normalizeParsed(obj), engine: "Groq (llama-3.3-70b)" };
  } catch {
    return null;
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getVerifiedActiveSession(req);
    if (!session) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json();
    const text = String(body.text || "").trim();
    const fileBase64 = typeof body.fileBase64 === "string" ? body.fileBase64.trim() : "";
    const mimeType = typeof body.mimeType === "string" ? body.mimeType.trim() : "";

    if (!text && !fileBase64) {
      return NextResponse.json(
        { success: false, error: "Paste resume text or upload a resume file (.pdf or .txt) to parse." },
        { status: 400 }
      );
    }

    // Limit base64 size (~4MB raw)
    if (fileBase64.length > 6 * 1024 * 1024) {
      return NextResponse.json(
        { success: false, error: "Resume file is too large (max 4 MB)." },
        { status: 400 }
      );
    }

    let result = await parseWithGemini({ text, fileBase64, mimeType });
    if (!result && text) {
      result = await parseWithGroq(text);
    }
    if (!result && text) {
      result = { parsed: extractWithRegex(text), engine: "Regex Fallback Extractor" };
    }

    if (!result) {
      return NextResponse.json(
        {
          success: false,
          error: "Could not parse binary PDF without AI connectivity. Please paste the resume text directly.",
        },
        { status: 422 }
      );
    }

    return NextResponse.json({
      success: true,
      engine: result.engine,
      parsed: result.parsed,
    });
  } catch (err: any) {
    console.error("POST /api/crm/integrations/resume-parse error:", err);
    return NextResponse.json(
      { success: false, error: err?.message || "Resume parsing failed." },
      { status: 500 }
    );
  }
}
