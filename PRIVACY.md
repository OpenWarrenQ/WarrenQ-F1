# Privacy and data use

WarrenQ F1 runs on your machine or server. The workbench stores local workspaces, conversation history, generated files, and diagnostic logs on that deployment. The services you use determine where requests are processed.

## Data sent to services

- **WarrenQ accounts.** Sign-in, registration, SMS verification, and account lookups send the information needed for those operations to the configured WarrenQ services.
- **Model providers.** A model request can include conversation text, instructions, excerpts or images from files, and tool results. The configured provider receives the inputs needed for inference.
- **Gildata tools and MCP.** Gildata services receive queries and the authentication data needed to process them. MCP servers receive tool arguments and other data passed to them for the task.
- **Messaging integrations.** Connecting WeChat, WeCom, or Feishu lets their services receive messages and files that you send or configure the workbench to deliver. WeChat file delivery uses an encrypted upload to the service's CDN.

Review the terms and privacy policies of the providers you configure for their processing and retention practices.

## Local logs and deployment

Diagnostic logs may contain portions of prompts or request and response bodies. Set `CODEX_IO_LOG=0` to disable the unified I/O log. Other application logs can still be present. Limit access to local logs, configuration, and workspace files, and remove personal information, credentials, and private service details before sharing logs.

Generated analyses and reports are intended for research. Verify their inputs and findings before using them in financial decisions. See the [Trademark Policy](./TRADEMARK%20POLICY.md) for branding terms.

See [Security](./SECURITY.md) to report a suspected security issue and [NOTICE](./NOTICE) for third-party software notices.
