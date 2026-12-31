import { NodeConnectionTypes } from "n8n-workflow";
import type { IExecuteFunctions, INodeExecutionData, INodeType, INodeTypeDescription } from "n8n-workflow";
import { extractStatement } from "../extract";

export class StatementExtract implements INodeType {
  description: INodeTypeDescription = {
    displayName: "Statement Extract (Gemini)",
    name: "statementExtract",
    group: ["transform"],
    version: 1,
    description: "Read a bank statement and check that its figures add up",
    defaults: { name: "Statement Extract" },
    inputs: [NodeConnectionTypes.Main],
    // Two outputs, so a statement that fails a check goes somewhere a person sees it.
    outputs: [NodeConnectionTypes.Main, NodeConnectionTypes.Main],
    outputNames: ["Checked", "Needs review"],
    credentials: [{ name: "geminiKey", required: true }],
    properties: [
      { displayName: "Binary Property", name: "binaryProperty", type: "string", default: "data" },
      { displayName: "Model", name: "model", type: "string", default: "gemini-2.5-flash" },
      { displayName: "Max Attempts", name: "maxAttempts", type: "number", default: 3 },
    ],
  };

  async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
    const items = this.getInputData();
    const checked: INodeExecutionData[] = [];
    const review: INodeExecutionData[] = [];
    const credentials = await this.getCredentials("geminiKey");

    for (let i = 0; i < items.length; i++) {
      const property = this.getNodeParameter("binaryProperty", i) as string;
      const binary = items[i]?.binary?.[property];
      const fileName = binary?.fileName ?? "";
      let json;
      let ok = false;
      try {
        const buffer = await this.helpers.getBinaryDataBuffer(i, property);
        const outcome = await extractStatement(buffer.toString("base64"), binary?.mimeType ?? "", {
          apiKey: credentials["apiKey"] as string,
          baseUrl: (credentials["baseUrl"] as string) || undefined,
          model: this.getNodeParameter("model", i) as string,
          maxAttempts: this.getNodeParameter("maxAttempts", i) as number,
        });
        ok = outcome.ok;
        json = { file_name: fileName, problems: outcome.problems, attempts: outcome.attempts, tokens: outcome.tokens, statement: outcome.statement ?? null };
      } catch (error) {
        json = { file_name: fileName, problems: [error instanceof Error ? error.message : String(error)], statement: null };
      }
      (ok ? checked : review).push({ json: json as never, pairedItem: { item: i } });
    }
    return [checked, review];
  }
}
