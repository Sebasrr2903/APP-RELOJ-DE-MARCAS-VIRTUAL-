ALTER TABLE marcacion_campo.staff ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'personal' CHECK (role IN ('personal','supervision'));
