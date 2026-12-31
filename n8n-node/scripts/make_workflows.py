"""Writes the two n8n workflows as JSON, so the queries live in one readable place."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
POSTGRES = {"postgres": {"id": "stmt-db", "name": "Statements DB"}}

LOAD = """with s as (
  insert into statements (account_last4, bank_name, period_start, period_end, opening, closing, file_name)
  values ($1, $2, $3::date, $4::date, $5, $6, $7)
  on conflict (account_last4, period_start, period_end) do nothing
  returning id
), t as (
  insert into transactions (statement_id, line_no, posted_on, description, amount)
  select s.id, x.line_no, (x.value->>'date')::date, x.value->>'description', (x.value->>'amount')::numeric
  from s, jsonb_array_elements($8::jsonb) with ordinality as x(value, line_no)
  returning 1
)
select $7 as file_name, (select count(*) from s) as statements_added, (select count(*) from t) as lines_added"""

NORMALISE = """// Payee names arrive with mixed spacing and case, which would hide a repeat charge from the report.
for (const item of $input.all()) {
  for (const row of item.json.statement.transactions) {
    row.description = row.description.replace(/\\s+/g, ' ').trim().toUpperCase();
  }
}
return $input.all();"""


def node(name, kind, position, parameters, version=1, **extra):
    return {"id": name.lower().replace(" ", "-"), "name": name, "type": kind, "typeVersion": version,
            "position": position, "parameters": parameters, **extra}


def query(sql, values):
    return {"operation": "executeQuery", "query": sql, "options": {"queryReplacement": values}}


def postgres(name, position, sql, values):
    return node(name, "n8n-nodes-base.postgres", position, query(sql, values), version=2.6, credentials=POSTGRES,
                retryOnFail=True, maxTries=3, waitBetweenTries=2000)


def main():
    intake = {
        "id": "statement-intake", "name": "Statement intake", "active": False,
        "settings": {"executionOrder": "v1", "errorWorkflow": "statement-errors"},
        "nodes": [
            node("Upload", "n8n-nodes-base.webhook", [0, 0], {"httpMethod": "POST", "path": "statements", "responseMode": "lastNode", "options": {}},
                 version=2.1, webhookId="statement-upload"),
            node("Read statement", "CUSTOM.statementExtract", [220, 0], {"binaryProperty": "data", "model": "gemini-2.5-flash", "maxAttempts": 3},
                 credentials={"geminiKey": {"id": "gemini-key", "name": "Gemini"}}),
            node("Tidy payees", "n8n-nodes-base.code", [440, -100], {"jsCode": NORMALISE}, version=2),
            postgres("Load statement", [660, -100], LOAD,
                     "={{ [$json.statement.account_last4, $json.statement.bank_name, $json.statement.period_start, $json.statement.period_end, "
                     "$json.statement.opening_balance, $json.statement.closing_balance, $json.file_name, JSON.stringify($json.statement.transactions)] }}"),
            postgres("Queue for review", [440, 120], "insert into review_queue (file_name, problems) values ($1, $2::jsonb) returning file_name, problems",
                     "={{ [$json.file_name, JSON.stringify($json.problems)] }}"),
        ],
        "connections": {
            "Upload": {"main": [[{"node": "Read statement", "type": "main", "index": 0}]]},
            "Read statement": {"main": [[{"node": "Tidy payees", "type": "main", "index": 0}], [{"node": "Queue for review", "type": "main", "index": 0}]]},
            "Tidy payees": {"main": [[{"node": "Load statement", "type": "main", "index": 0}]]},
        },
    }
    errors = {
        "id": "statement-errors", "name": "Statement errors", "active": False, "settings": {"executionOrder": "v1"},
        "nodes": [
            node("On failure", "n8n-nodes-base.errorTrigger", [0, 0], {}),
            postgres("Record failure", [220, 0], "insert into workflow_errors (workflow, node, message) values ($1, $2, $3)",
                     "={{ [$json.workflow.name, $json.execution.lastNodeExecuted || '', ($json.execution.error.message || '').slice(0, 500)] }}"),
        ],
        "connections": {"On failure": {"main": [[{"node": "Record failure", "type": "main", "index": 0}]]}},
    }
    out = ROOT / "workflows"
    out.mkdir(exist_ok=True)
    for name, workflow in (("intake", intake), ("errors", errors)):
        (out / f"{name}.json").write_text(json.dumps(workflow, indent=2) + "\n", encoding="utf-8")
    print("wrote", out)


if __name__ == "__main__":
    main()
