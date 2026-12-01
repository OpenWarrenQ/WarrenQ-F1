
Compliance, Privacy & License

As a fully self-hostable Agent workbench designed for the financial vertical domain, we place the highest priority on compliance and data security. Please read the following statements carefully before using, deploying, or modifying this project.

1. License & Trademarks
*   Code License: The core code of this project (including the frontend and partial Agent infrastructure) is open-sourced under the [Apache License 2.0](./LICENSE). You are free to copy, modify, and distribute the code, provided you retain the original copyright notices and the [NOTICE](./NOTICE) file.
*  Trademark Isolation: Please note that the open-source license ONLY grants rights to the code and DOES NOT include any authorization for the " JuYuan " trademark and official logos. Any derivative works, forks, or commercial distributions based on this project must remove official branding and must not imply official endorsement. For details, please strictly follow [TRADEMARK.md](./TRADEMARK.md).
*   Scope Boundary: This open-source edition (Community Edition) only includes the basic Agent capabilities. The full skill & expert plugins, and proprietary commercial data services are NOT included in this repository. For related capabilities, please refer to our commercial standard products.

2. Data Privacy & Self-Hosting
This product is designed with a priority on local/private deployment. When you deploy this project on your own servers or local environment, you (or your organization) act as the "Data Controller" for all data processing activities within the system.
*  No Business Data Collection: Any Prompts, uploaded attachments, chat histories, and AI-generated business reports during your use of the system are stored solely in your local environment. We (JuYuan) have no right to access, collect, or intercept any such business data.
*  Official Service Dependencies (if enabled): If you choose to connect to official JuYuan cloud services for authentication, billing, or data APIs, we will only collect necessary account information and model invocation metadata (e.g., token usage) for billing and security auditing. We will not inspect or obtain your specific chat contents.
*   Compliance Responsibility: If you process personal information containing individual identities (e.g., customer lists, transaction records) within the system, you must ensure you have obtained lawful authorization from the data subjects, implement security measures such as data anonymization and encryption, and independently comply with relevant laws and regulations (such as the PIPL).

3. AI-Generated Content Disclaimer
*   Not Investment Advice: Any data, charts, analyses, and AI-generated content output by this product are for internal research, testing, and reference purposes only, and strictly do not constitute any investment advice, offer, or commitment.
*   Hallucinations & Accuracy: Due to the inherent nature of large language models, AI-generated content may contain factual errors, omissions, or "hallucinations." You must manually review and fact-check the final outputs. Do not blindly rely on the system to make commercial, financial, or legal decisions.
*  Regulatory Redlines: You must not use this system (or derivative versions based on this project) to provide unlicensed securities investment consulting, discretionary wealth management, or illegal stock recommendation services to the public.

4. Security Best Practices for Developers
*   Secret Protection**: Absolutely do NOT commit configuration files containing API Keys, database passwords, internal IPs, or real customer data (e.g., `.env`) to any public code repository (such as GitHub).
*  Vulnerability Reporting: We take code security seriously. If you discover any security vulnerabilities or potential data leakage risks in this project, please do NOT open a public Issue. Please email hundsun-juyuan@gildata.com directly. We will contact you and address it as soon as possible.

> Special Note on Historical Components & Licensing: 
> Regarding certain historical Skill components (such as those derived from the Anthropic ecosystem or where historical sources cannot be precisely traced), we are continuously conducting licensing compliance audits. The relevant situation is truthfully disclosed in the [NOTICE](./NOTICE) file. Before using such specific components, please evaluate and bear the corresponding risks of open-source license compatibility.