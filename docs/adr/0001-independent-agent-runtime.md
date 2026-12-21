# Independent agent runtime

Next.js provides the web application, and the Go REST backend owns business writes. The Commission Agent runs in a separate TypeScript worker using Mastra and Claude. The backend and worker can be developed and tested independently against their shared message contracts.

Running the Commission Agent inside the Go backend would tie model and workflow changes to the backend's release cycle.
