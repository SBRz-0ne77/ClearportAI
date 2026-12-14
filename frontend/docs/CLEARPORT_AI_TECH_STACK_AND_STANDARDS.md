# CLEARPORT AI
## Complete Technology Stack & Engineering Standards

### 1. Programming Languages

| Language | Responsibility |
|---|---|
| TypeScript | Frontend and core backend |
| Python | AI, machine learning, OCR and document processing |
| SQL | Database queries, schemas and policies |

**Principle:** Use TypeScript for the main application and Python for specialized AI workloads. Avoid introducing additional languages without a clear engineering requirement.

---

### 2. Frontend Stack

**Frameworks and core technologies**
- Next.js — App Router
- React
- TypeScript
- Tailwind CSS
- shadcn/ui
- Lucide React

**Libraries**
- React Hook Form — form management
- Zod — input validation
- Native Fetch API — HTTP communication
- Zustand — shared client-side state when necessary
- Recharts — data visualization
- date-fns — date and time handling

**Engineering approach**
- Component-based architecture.
- Reusable UI components and design system.
- Separation of UI, presentation and business logic.
- Server Components by default where appropriate.
- Client Components only when interactivity is necessary.
- Centralized API client and error handling.
- Client-side validation combined with mandatory backend validation.

**Restriction:** No TanStack Query, Table, Router or other TanStack libraries.

---

### 3. Core Backend Stack

**Framework and runtime**
- Node.js
- Express.js 5
- TypeScript
- Prisma ORM
- PostgreSQL

**Backend libraries**
- Zod — request and response validation
- Helmet — HTTP security headers
- CORS middleware — cross-origin access control
- express-rate-limit — rate limiting
- Pino — structured logging
- pino-http — HTTP request logging
- OpenAPI 3.x — API specifications
- Swagger UI — API documentation

**Testing**
- Vitest
- Supertest

**Architecture**
- Modular Monolith.
- Domain-oriented module boundaries.
- Controller-Service-Repository separation where appropriate.
- Dependency injection through explicit interfaces and composition.
- Centralized exception handling.
- Consistent API response structure.
- Versioned public APIs, such as /api/v1.

Express will provide the unified public API gateway layer. A separate gateway product is unnecessary initially.

---

### 4. Authentication and Authorization

**Proposed technologies**
- Better Auth — authentication framework, subject to feature and security evaluation.
- Argon2id — password hashing.
- Secure HTTP-only cookies — browser session protection.
- JWT — short-lived signed tokens for appropriate service-to-service or delegated authentication scenarios.
- OAuth 2.0 / OpenID Connect — future enterprise SSO and identity federation.

**Security standards**
- Role-Based Access Control (RBAC).
- Organization-level authorization.
- Resource-level permission checks.
- Secure session management.
- Refresh-token rotation if using refresh tokens.
- CSRF protection for cookie-authenticated operations.
- Authentication and authorization must remain separate.

**Important architectural decision:** Do not use JWT everywhere just because it is popular. For the browser application, secure server-managed sessions with HTTP-only cookies are a sensible default. Use short-lived JWTs where stateless service authentication or delegated authorization is justified.

Every protected operation must verify the user, organization, role and resource permissions on the backend.

---

### 5. API Communication and Inter-Service Protocols

| Communication | Technology / Protocol |
|---|---|
| Browser to backend | HTTPS REST API |
| Frontend to Next.js server | Next.js server-side communication |
| Express to Python AI service | Internal HTTP REST + JSON |
| Real-time updates | WebSocket, when required |
| API documentation | OpenAPI 3.x |
| Message serialization | JSON initially |
| Binary document transfer | S3-compatible object storage |

**Transport security**
- HTTPS using TLS 1.2 or TLS 1.3.
- Private internal service communication.
- Mutual TLS (mTLS) where stronger service identity is required.
- Service-to-service authentication.
- Request timeouts and payload-size limits.

**gRPC decision:** Do not introduce gRPC initially. REST/JSON is sufficient for our expected backend-to-AI communication. gRPC with Protocol Buffers can be evaluated later if measured performance or streaming requirements justify it.

---

### 6. Message Queues and Asynchronous Processing

**Technologies**
- Redis — in-memory data store and queue backend.
- BullMQ — Node.js job queue.
- ioredis — Node.js Redis client.

**Use cases**
- Document uploads and processing.
- OCR jobs.
- Text extraction.
- Embedding generation.
- AI document analysis.
- Background report generation.
- Notifications and scheduled tasks.

**Message handling standards**
- Asynchronous job processing.
- Retry policies with exponential backoff.
- Job timeouts.
- Idempotent job handlers.
- Failed-job tracking and recovery.
- Dead-letter handling through a failed-job workflow.
- Job prioritization where appropriate.
- Concurrency limits.
- Monitoring of queue depth and processing time.

**Important:** BullMQ is Node.js-oriented. The Node.js backend and workers will own the queue. They will communicate with Python through authenticated internal HTTP APIs rather than having Python workers directly consume BullMQ jobs.

**Kafka decision:** Kafka is not required initially. BullMQ and Redis are sufficient for our initial asynchronous workloads. Kafka can be considered if event volume, independent consumers or event-streaming requirements eventually justify it.

---

### 7. Database and Data Storage

**Primary database**
- PostgreSQL.

**Vector search**
- pgvector extension.

**Database access**
- Prisma ORM for TypeScript application access.
- SQL for advanced queries and database-specific operations.
- PostgreSQL migrations for controlled schema changes.

**Search**
- PostgreSQL Full-Text Search.
- pgvector semantic similarity search.
- Hybrid keyword and vector retrieval.

**Document storage**
- Amazon S3 or compatible object storage.
- Private buckets.
- Short-lived presigned URLs.
- File metadata stored in PostgreSQL, not large document binaries.

**Database engineering**
- Relational data modeling.
- Proper indexing.
- Foreign-key constraints.
- Transaction management.
- Connection pooling.
- Database migration discipline.
- Organization-scoped queries.
- PostgreSQL Row-Level Security (RLS).
- Backup and recovery procedures.

Use one primary PostgreSQL deployment initially rather than introducing multiple databases.

---

### 8. AI, Machine Learning and Document Processing

**Core framework**
- Python.
- FastAPI.
- Pydantic.

**AI and workflow libraries**
- LangGraph — complex multi-step AI workflows.
- sentence-transformers — text embeddings.
- Hugging Face Transformers — model integration.
- LangChain Core — optional utilities where useful.

**Document processing**
- PyMuPDF — PDF text extraction.
- PaddleOCR — OCR.
- Tesseract OCR — alternative OCR engine.
- Pandas and NumPy — structured data processing when necessary.

**Evaluation**
- Ragas — RAG evaluation.
- pytest — Python testing.

**AI engineering standards**
- Retrieval-Augmented Generation (RAG).
- Chunking and metadata-aware document indexing.
- Source attribution and citation verification.
- Context-window management.
- Model-specific tokenization.
- Prompt versioning.
- AI response validation.
- Hallucination evaluation.
- Retrieval relevance evaluation.
- Model and inference cost tracking.

**Tokenization clarification:** Tokenization is different from JWT authentication. For LLMs, use the tokenizer corresponding to the selected model, such as Hugging Face AutoTokenizer. Use tiktoken when working with compatible OpenAI tokenization. Token counting helps control context windows, prompt sizes and inference costs.

---

### 9. AI Security and Guardrails

- Treat uploaded documents and retrieved content as untrusted input.
- Defend against prompt injection.
- Never allow an LLM to independently determine user permissions.
- Never expose unrestricted SQL execution or arbitrary system commands to an LLM.
- Use allowlisted AI tools with validated input schemas.
- Enforce authorization in deterministic backend code.
- Apply context and document access filters before retrieval.
- Validate AI outputs before consequential business operations.
- Require human approval for sensitive trade, financial and regulatory actions.
- Apply per-user and per-organization usage limits.
- Maintain AI request and response audit metadata without unnecessarily logging sensitive document contents.

---

### 10. Application Security Protocols

**Network and transport**
- TLS 1.2 / TLS 1.3.
- HTTPS everywhere.
- Secure internal service communication.
- CORS allowlisting.
- Private service endpoints where possible.

**Application security**
- OWASP ASVS security requirements.
- OWASP Top 10 threat mitigation.
- Helmet security headers.
- Content Security Policy (CSP).
- CSRF protection.
- XSS prevention.
- SQL injection prevention through parameterized queries and ORM practices.
- Input validation and output encoding.
- Rate limiting and abuse prevention.
- Secure cookie configuration.

**Data security**
- Encryption in transit.
- Encryption at rest.
- Secure secret management.
- Least-privilege access.
- Organization-level data isolation.
- Audit logging.
- Sensitive-data minimization.
- Retention and deletion policies.

**File security**
- File type and size validation.
- MIME type verification.
- Malware scanning before document processing.
- Private object storage.
- Restricted download access.
- Controlled document retention.

---

### 11. Observability, Logging and Monitoring

**Proposed technologies**
- Pino — application logs.
- OpenTelemetry — traces and telemetry instrumentation.
- Prometheus — metrics collection.
- Grafana — monitoring dashboards.
- Sentry — application error tracking.

**Monitor**
- API response time.
- Error rates.
- Database performance.
- Queue depth and processing failures.
- Python AI service health.
- Model inference latency.
- Token consumption.
- Resource utilization.
- Authentication failures.
- Suspicious activity.

Use structured logs and correlation IDs to trace a request across the frontend, backend, queue workers and AI service.

---

### 12. Testing and Quality Assurance

| Area | Technology |
|---|---|
| Frontend testing | Vitest + React Testing Library |
| Browser end-to-end testing | Playwright |
| Backend testing | Vitest + Supertest |
| Python testing | pytest |
| API contracts | OpenAPI |
| Load testing | k6 |
| Security testing | OWASP ZAP and dependency scanning |

**Testing standards**
- Unit testing.
- Integration testing.
- End-to-end testing.
- API contract testing.
- Authentication and authorization testing.
- Tenant-isolation testing.
- Load and stress testing.
- AI retrieval and answer-quality evaluation.
- Failure and recovery testing.

---

### 13. Dependency and Code Security

**Engineering tools**
- ESLint — TypeScript/JavaScript linting.
- Prettier — code formatting.
- TypeScript strict mode.
- Ruff — Python linting and formatting.
- mypy — optional Python static type checking.
- Dependabot — dependency update monitoring.
- npm audit — JavaScript dependency vulnerability checks.
- pip-audit — Python dependency vulnerability checks.
- Trivy — container and image vulnerability scanning when containerization is introduced.

**Standards**
- Lock dependency versions.
- Review dependency updates.
- Avoid unnecessary packages.
- Store secrets outside source code.
- Use environment-specific configuration.
- Never commit API keys or credentials.
- Require code review for security-sensitive changes.

---

### 14. Software Engineering Principles

The entire project should follow these principles:

1. SOLID principles.
2. Separation of concerns.
3. Clean and modular architecture.
4. Domain-driven design principles where useful.
5. DRY — Don't Repeat Yourself.
6. KISS — Keep It Simple.
7. Explicit dependency management.
8. Strong typing and input validation.
9. Secure by design.
10. Least privilege.
11. Fail-safe defaults.
12. Idempotent asynchronous processing.
13. Centralized error handling.
14. API versioning and backward compatibility.
15. Test-driven development where appropriate.
16. Documentation and maintainability.
17. Performance measurement before optimization.
18. Avoid premature microservices and unnecessary infrastructure.

---

### 15. Final Application Architecture Baseline

**Architecture style:** Hybrid Modular Monolith + Independent AI Service.

| Layer | Selected technology |
|---|---|
| Frontend | Next.js + React + TypeScript |
| Core backend | Node.js + Express.js 5 + TypeScript |
| AI service | Python + FastAPI |
| ORM | Prisma |
| Database | PostgreSQL |
| Vector search | pgvector |
| Cache | Redis |
| Job queue | BullMQ |
| Authentication | Better Auth, subject to evaluation |
| Password hashing | Argon2id |
| Browser authentication | Secure HTTP-only sessions |
| Service communication | HTTPS REST/JSON |
| API documentation | OpenAPI + Swagger UI |
| AI workflows | LangGraph, selectively |
| Embeddings | sentence-transformers |
| Document extraction | PyMuPDF |
| OCR | PaddleOCR / Tesseract |
| File storage | Amazon S3 |
| Logging | Pino |
| Observability | OpenTelemetry + Prometheus + Grafana |
| Error tracking | Sentry |
| Testing | Vitest + Supertest + pytest + Playwright |
| Load testing | k6 |

### Explicitly Deferred

The following will be designed in separate specifications rather than mixed into the application stack:

- AWS infrastructure and networking.
- Cloudflare configuration.
- Docker and deployment topology.
- CI/CD pipelines.
- Production hosting and scaling.
- Disaster recovery.
- Distributed multi-GPU server and local LLM infrastructure.
- Multi-region deployment.

The application architecture must remain compatible with these future additions without requiring a complete redesign.