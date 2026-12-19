---
type: tool_order
before: { tool: Bash, input_match: 'agent-setup\S*\s+measure\s+start' }
after: { tool: Bash, input_match: 'agent-setup\S*\s+measure\s+stop' }
---
