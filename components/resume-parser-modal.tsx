"use client";

import { useState } from "react";
import { Modal } from "@/components/ui";
import { useCandidateStore } from "@/lib/crm/candidate-store";
import { useLeadStore } from "@/lib/crm/lead-store";
import { useAuth } from "@/lib/crm/auth-context";
import { useToast } from "@/lib/crm/toast-context";

interface ParsedResumeData {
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

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      const idx = result.indexOf(",");
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error("Could not read file."));
    reader.readAsDataURL(file);
  });
}

export function ResumeParserModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const candStore = useCandidateStore();
  const leadStore = useLeadStore();
  const { user } = useAuth();
  const { show } = useToast();

  const [resumeText, setResumeText] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [parsing, setParsing] = useState(false);
  const [engine, setEngine] = useState("");
  const [parsed, setParsed] = useState<ParsedResumeData | null>(null);
  const [skillsText, setSkillsText] = useState("");

  const handleFileChange = async (file: File | null) => {
    setSelectedFile(file);
    if (!file) return;
    if (/\.(txt|md|csv)$/i.test(file.name)) {
      const txt = await file.text().catch(() => "");
      if (txt) setResumeText(txt);
    }
  };

  const handleParse = async () => {
    if (!resumeText.trim() && !selectedFile) {
      show("Paste resume text or choose a .pdf / .txt file first.");
      return;
    }

    setParsing(true);
    try {
      let fileBase64 = "";
      let mimeType = "";
      if (selectedFile && !/\.(txt|md|csv)$/i.test(selectedFile.name)) {
        fileBase64 = await fileToBase64(selectedFile);
        mimeType = selectedFile.type || "application/pdf";
      }

      const res = await fetch("/api/crm/integrations/resume-parse", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          text: resumeText,
          fileBase64,
          mimeType,
          fileName: selectedFile?.name || "",
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Resume parsing failed.");
      }

      const p = data.parsed as ParsedResumeData;
      setParsed(p);
      setSkillsText((p.skills || []).join(", "));
      setEngine(data.engine || "AI Extractor");
      show(`Parsed resume using ${data.engine}.`);
    } catch (err: any) {
      show(err?.message || "Could not parse resume.");
    } finally {
      setParsing(false);
    }
  };

  const handleSaveCandidate = () => {
    if (!parsed) return;
    const skills = skillsText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    candStore.createCandidate({
      name: parsed.name || "Parsed Candidate",
      role: parsed.role || parsed.technology || "Software Engineer",
      location: parsed.location || "USA",
      experience: parsed.experience || "N/A",
      email: parsed.email,
      phone: parsed.phone,
      skills,
      profileUrl: parsed.linkedin,
      source: "AI Resume Parser",
      stage: "New",
      notes: parsed.summary
        ? [
            {
              id: `note_${Date.now()}`,
              text: parsed.summary,
              author: user?.name || "AI Resume Parser",
              createdAt: new Date().toISOString(),
            },
          ]
        : [],
    });

    show(`Saved "${parsed.name || "Candidate"}" to Candidates database.`);
    setParsed(null);
    setResumeText("");
    setSelectedFile(null);
    onClose();
  };

  const handleSaveLead = () => {
    if (!parsed) return;
    leadStore.createLead({
      name: parsed.name || "Parsed Lead",
      email: parsed.email,
      phone: parsed.phone,
      linkedin: parsed.linkedin,
      location: parsed.location || "USA",
      technology: parsed.technology || parsed.role || skillsText.split(",")[0] || "Technology",
      experience: parsed.experience,
      visaStatus: parsed.visaStatus,
      leadSource: "AI Resume Parser",
      leadPerson: user?.name || "Support Admin",
      salesPerson: user?.name || "Support Admin",
      remark: parsed.summary,
      stage: "Resume Lead",
    });

    show(`Saved "${parsed.name || "Lead"}" as Resume Lead.`);
    setParsed(null);
    setResumeText("");
    setSelectedFile(null);
    onClose();
  };

  return (
    <Modal open={open} onClose={onClose} title="AI Resume Parser" width={640}>
      <div style={{ display: "grid", gap: 12 }}>
        <div>
          <label style={{ fontSize: 12, fontWeight: 600, display: "block", marginBottom: 4 }}>
            Upload Resume (.pdf or .txt)
          </label>
          <input
            type="file"
            accept=".pdf,.txt,.md"
            onChange={(e) => void handleFileChange(e.target.files?.[0] || null)}
          />
          {selectedFile && (
            <small style={{ color: "var(--mu)", display: "block", marginTop: 4 }}>
              Selected: {selectedFile.name} ({Math.round(selectedFile.size / 1024)} KB)
            </small>
          )}
        </div>

        <div>
          <label style={{ fontSize: 12, fontWeight: 600, display: "block", marginBottom: 4 }}>
            Or Paste Resume Content
          </label>
          <textarea
            rows={6}
            placeholder="Paste candidate resume text here (name, contact info, experience, skills, visa status)…"
            value={resumeText}
            onChange={(e) => setResumeText(e.target.value)}
          />
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <span style={{ fontSize: 12, color: "var(--mu)" }}>
            {engine ? `Last parsed via: ${engine}` : "Powered by Gemini AI with regex fallback"}
          </span>
          <button type="button" className="btn" onClick={handleParse} disabled={parsing}>
            {parsing ? "Parsing…" : "✦ Extract Candidate Fields"}
          </button>
        </div>

        {parsed && (
          <div
            className="card"
            style={{
              background: "var(--bg)",
              padding: 14,
              display: "grid",
              gap: 10,
              marginTop: 4,
            }}
          >
            <b>Extracted Profile (Editable)</b>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <div>
                <label style={{ fontSize: 11, color: "var(--mu)" }}>Name</label>
                <input
                  value={parsed.name}
                  onChange={(e) => setParsed({ ...parsed, name: e.target.value })}
                />
              </div>
              <div>
                <label style={{ fontSize: 11, color: "var(--mu)" }}>Role / Title</label>
                <input
                  value={parsed.role}
                  onChange={(e) => setParsed({ ...parsed, role: e.target.value })}
                />
              </div>
              <div>
                <label style={{ fontSize: 11, color: "var(--mu)" }}>Email</label>
                <input
                  value={parsed.email}
                  onChange={(e) => setParsed({ ...parsed, email: e.target.value })}
                />
              </div>
              <div>
                <label style={{ fontSize: 11, color: "var(--mu)" }}>Phone</label>
                <input
                  value={parsed.phone}
                  onChange={(e) => setParsed({ ...parsed, phone: e.target.value })}
                />
              </div>
              <div>
                <label style={{ fontSize: 11, color: "var(--mu)" }}>Location</label>
                <input
                  value={parsed.location}
                  onChange={(e) => setParsed({ ...parsed, location: e.target.value })}
                />
              </div>
              <div>
                <label style={{ fontSize: 11, color: "var(--mu)" }}>Experience / Visa</label>
                <input
                  value={`${parsed.experience}${parsed.visaStatus ? ` (${parsed.visaStatus})` : ""}`}
                  onChange={(e) => setParsed({ ...parsed, experience: e.target.value })}
                />
              </div>
            </div>

            <div>
              <label style={{ fontSize: 11, color: "var(--mu)" }}>Skills (comma-separated)</label>
              <input
                value={skillsText}
                onChange={(e) => setSkillsText(e.target.value)}
              />
            </div>

            <div>
              <label style={{ fontSize: 11, color: "var(--mu)" }}>Summary</label>
              <textarea
                rows={2}
                value={parsed.summary}
                onChange={(e) => setParsed({ ...parsed, summary: e.target.value })}
              />
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, flexWrap: "wrap" }}>
              <button type="button" className="btn ghost" onClick={handleSaveLead}>
                + Save as Resume Lead
              </button>
              <button type="button" className="btn" onClick={handleSaveCandidate}>
                + Save to Candidates
              </button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
