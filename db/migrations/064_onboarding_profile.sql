-- Onboarding guiado: respostas que montam o perfil da empresa (como os clientes chegam, como cobra, onde atende e o
-- que mais atrapalha hoje). Servem para recomendar módulos e objetivos e ficam guardadas para a consultoria e a IA.

CREATE TABLE onboarding_answers (
  company_id TEXT PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
  answers_json TEXT NOT NULL CHECK (length(answers_json) <= 8000),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
