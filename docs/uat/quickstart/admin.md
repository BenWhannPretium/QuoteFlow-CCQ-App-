# QuoteFlow quick-start: Admin

**What QuoteFlow is for you.** You keep the business rules as data: value lists, reason codes, workflow labels, settings, scoring and user scope. Each change needs a reason and goes to the decision log. Seed values stay **Provisional** until their owner approves them.

**Your Command Center: Administration.** Click **Open admin**. At the top are two views: **My work** and **Analytics**. Your menu also has **New intake**, both queues, **Pipeline** and **Approvals**.

## What you'll do

1. **Change configuration.** **Admin** → **Value lists**, **Reason codes**, **Workflow labels and rules**, **App settings** or **Scoring model**. Say why in "Why are you making this change?" and click **Save change**. Once the owner signs off, set **Approval** to **Mark approved by me**. After you change **model_summary_templates**, click **Read uploaded workbooks again** under it: QuoteFlow reads up to 50 current workbooks that it could not read before, keeps each new reading beside the old one and says how many it could read.
1a. **New entries in an approved list (FB-48, FB-51).** A list entry that the build adds after the owner signed the list off shows as **Provisional** until the owner approves it, for example **Blend of resins** on Danielle Leu's Resin list. To stop offering one meanwhile: **Edit** → clear **Active (offered in pick lists)** → **Save change**. Quotes that use it keep it. When the owner approves it, set **Approval** to **Mark approved by me**.
2. **Set user scope.** **Admin** → **Users and scope** → **Scope**. Roles come from the `SG-CCQ-*` groups in Entra; ask IT to change those.
3. **Watch the integrations.** **Admin** → **Integrations**: Salesforce sync runs, the Fabric mirror check and the pricing-history import. Set the **Salesforce Lightning URL** in **App settings** so every quote links to its Salesforce opportunity. Until it is set, quotes show the opportunity ID, and you (only Admins) see **Set the Salesforce URL in Admin → Settings** beside it.
3a. **Hand-off settings (FB-42, provisional).** **App settings** → **csr_teams**: each CSR lead's email and their team's emails (any case). Under the editor, **Who has signed in** shows who has signed in and holds the CSR lead or CSR role, and who still needs the role from IT. **handoff_npi_assignee_roles**: who the NPI hand-off lead may assign (PostAward, ProductEngineer). **finance_reads_costing_workbook**: whether Finance opens the costing model file.
3b. **Stalled-item reminders (FB-47, provisional, off).** **App settings** → **stalled_reminders_enabled** switches on a once-a-day bell reminder to whoever a quote has waited on too long: **stalled_reminder_after_days** (business days per stage), **stalled_reminder_repeat_days**, **stalled_reminder_max** and **stalled_reminder_hour_central**. It stays off until Bailey approves the numbers. Each reminder is in the **Audit log**.
4. **Triage UAT reports.** **Admin** → **Feedback**: set status, owner and a GitHub issue link.
5. **Read the audit.** **Admin** → **Audit log**, **Decision log**, **Usage report**, **ERF linkage**.

## What changed from the ERF

- Rules are configuration, not code. No developer is needed to change a label, a reason code or a threshold.
- Every change is versioned with who, what, why and when.
- No local accounts. Access comes only from Entra groups.

## Who to ask

- **Bailey Schmitt**, product owner and interim approver of config changes.
- **Tre Curry**, coordination. **Ben Whann**, builder.
- Found a problem? Click **Report an issue** in your user menu or at the bottom of any page.
- **Not sure what a term means?** Click the **i** beside a field, or open **Glossary** in your user menu. Once you know the forms, untick **Show field definitions** in the same menu (or on the **Email preferences** page): the help under each field then sits behind its **i**. The setting follows you to any device.
