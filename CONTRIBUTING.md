
# Contributing to WarrenQ F1

English · [简体中文](./CONTRIBUTING.zh-CN.md)

We welcome bug reports, technical analysis, feature requests, and design discussions through the [WarrenQ F1 issue tracker](https://github.com/OpenWarrenQ/WarrenQ-F1/issues). Clear reproduction steps, practical use cases, and root-cause analysis help the Hundsun Gildata team investigate problems and prioritize improvements.

> Maintainer action before publication — [Add  the official WarrenQ F1 issue tracker link here](https://github.com/OpenWarrenQ/WarrenQ-F1/issues).

## How we manage contributions

**We currently do not accept external code contributions or pull requests. The Hundsun Gildata team handles code changes.**

A pull request (PR) is a proposal to merge code changes into the project. Community participation in WarrenQ F1 centers on issue reports, technical findings, and discussions of possible solutions.

Changes can affect the workspace, agent runtime, financial data services, and desktop app. The team evaluates each change against the overall architecture, compatibility requirements, and release plans, and coordinates implementation and validation across these components.

If you have identified a root cause or a possible fix, share your findings in an issue. Reproduction details, technical observations, and design discussions help the team assess the problem and determine how to address it.

## Reporting bugs

Search existing issues before opening a new one. If the problem has already been reported, add any new information to the existing issue.

Include the details relevant to your report.

- Clear steps to reproduce the problem.
- Expected and actual behavior.
- Your WarrenQ F1 version, operating system, and browser or desktop app version, as applicable.
- Relevant logs, error messages, or screenshots.
- Any root-cause analysis, technical observations, or possible approaches to a fix.

### Financial data issues

For unexpected data, missing records, or differences between sources, include the information needed to reproduce the query and compare the results.

- The security identifier and market, or the fund, index, industry, or economic indicator involved.
- The reporting period, data date, or query time, as applicable.
- The metric name and definition, including relevant units, currency, or price-adjustment settings.
- The prompt or query and an example of the unexpected data.
- The reference source and its date, if you are comparing results.

### MCP and model issues

For connection failures, tool errors, or model-related problems, include the relevant configuration and execution details.

- The model and MCP services used.
- Whether the preconfigured Hundsun Gildata MCP connection was enabled.
- The affected tool, task, or workflow.
- Relevant errors and the approximate time of the failure.
- Recent configuration changes, if any.

### Analysis result issues

For a calculation or conclusion you believe is incorrect, provide enough context to trace the result.

- The original prompt and relevant inputs, using a sanitized sample where needed.
- The specific calculation, conclusion, or passage in question.
- The expected calculation or interpretation and the evidence supporting it.
- Relevant source dates and assumptions.

Remove API keys, access tokens, account credentials, client information, and nonpublic business data before sharing logs, screenshots, or files. A small sanitized example that reproduces the problem is especially helpful.

## Requesting features

Search for an existing request before opening a new one. If you find a matching request, add your use case or support it with a reaction.

Describe the task you are trying to complete, what makes it difficult today, the behavior you would like, and how it would improve your workflow. For financial use cases, include the relevant markets, asset classes, data sources, and expected output where useful.

Examples such as a market recap, company research, fund comparison, or a recurring monitoring task help us understand the need and assess its value to other users.

## Community values

- Treat participants with respect, including those with different backgrounds and levels of experience.
- Keep discussions focused on the problem, the evidence, and possible solutions.
- Assume good intent and ask for clarification when a message is ambiguous.
- Share reproduction methods, investigations, and practical experience so others can learn from your findings.

## Security

Keep details of potential security vulnerabilities private and contact the maintainers through the designated private reporting channel. This includes vulnerabilities involving accounts, credentials, data access, or code execution.

Include the affected version, reproduction conditions, steps to reproduce, and potential impact. Remove unrelated sensitive data from the report.

> Maintainer action before publication — Add a verified private security reporting channel, such as a security contact email or a private vulnerability reporting link.
