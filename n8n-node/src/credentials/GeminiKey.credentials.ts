import type { ICredentialType, INodeProperties } from "n8n-workflow";

// n8n stores this encrypted with its instance key, so the key is never written into a workflow file.
export class GeminiKey implements ICredentialType {
  name = "geminiKey";
  displayName = "Gemini API Key"; // COPY-OK: the name n8n users know a credential by
  properties: INodeProperties[] = [
    { displayName: "API Key", name: "apiKey", type: "string", typeOptions: { password: true }, default: "" }, // COPY-OK: Google calls it an API key
    { displayName: "Base URL", name: "baseUrl", type: "string", default: "" }, // COPY-OK: only set to point at a test server
  ];
}
