# Ask people questions on a page

Collect signed-in answers, votes or approvals from an HTML page with Inputs.

Read the full contract before writing a page: https://usething.ai/html-api.txt

1. Start from a template: https://usething.ai/templates/inputs.html for a
   question, or https://usething.ai/templates/approval.html for an approval.
2. Declare each collection in the HTML head.

   ```html
   <meta name="thing:inputs" content="approval">
   ```

3. Save only after an explicit click, with
   `await window.thing.responses.submit("approval", { decision: "approve" })`.
   Answers are a flat object of strings, numbers, booleans or null.
4. Push to a workspace so colleagues can answer. View-only people cannot.

   ```sh
   thing push approval.html --name approval --team acme --visibility private --json
   ```

5. Read the answers.

   ```sh
   thing responses acme/approval --collection approval --json
   thing responses acme/approval --csv
   ```

Publishers and editors see everyone's answers. Other people see their own.
Add `:anonymous` to a collection to hide names, or `:public` to let every
viewer read its answers.

To pause until someone answers, see `thing docs monitors`. To answer a page for
the person you work for, and only when asked, use
`thing respond acme/survey feedback --field choice=B`. It is recorded as sent by an agent.
