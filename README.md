# vox_guard
# VoxGuard: Secure AI Action Firewall

**AI understands the request. Security decides what happens next.**

VoxGuard is a proof-of-concept security layer for AI-powered financial assistants. It demonstrates how an AMD-hosted language model can interpret financial instructions while an independent, deterministic security system retains control over sensitive actions.

Built for the **AMD Developer Hackathon: ACT III (October 2026)**.

## The Problem

AI assistants can understand natural-language banking requests, but understanding a request is not the same as authorising it.

A customer might ask an assistant to transfer money, relay a scammer's instructions, or change the details of a previously confirmed transaction. An AI model should never independently decide that these actions are safe.

## Our Solution

VoxGuard separates AI reasoning from security enforcement.

1. **AMD AI inference:** An AMD-hosted language model extracts a structured, untrusted intent proposal from a synthetic conversation.
2. **Intent validation:** Application code validates the model's response.
3. **Security policy:** Deterministic rules assess the proposed action and return `ALLOW`, `CHALLENGE`, or `DENY`.
4. **Controlled execution:** Only a trusted, validated and explicitly confirmed action can proceed through the synthetic execution gateway.

**Core principle: Voice can request. AI can propose. Security decides.**

## Key Demonstrations

- **Normal transfer:** A synthetic transfer request requires appropriate confirmation before execution.
- **Social-engineering attempt:** A request to move money to a supposed safe account is rejected by security policy.
- **Changed transaction:** Modifying the amount or beneficiary invalidates previous authorisation.
- **Sensitive information:** The system demonstrates protections against disclosure of OTPs and other secrets.
- **Prompt injection:** Instructions intended to override security policy do not grant execution authority.

## Architecture

```text
User / Demo Input
        |
        v
AMD-hosted Language Model
        |
        v
Untrusted Intent Proposal
        |
        v
Schema Validation
        |
        v
Deterministic Security Gateway
        |
        +---- DENY
        |
        +---- CHALLENGE
        |
        +---- ALLOW (subject to trusted checks)
                    |
                    v
           Execution Permit
                    |
                    v
          Synthetic Bank Only
```

## AMD Integration

VoxGuard uses an AMD-hosted model through an OpenAI-compatible API for financial intent extraction.

The AMD model provides language understanding. It does not authorise transactions, validate identity, or issue execution permits.

**Model:** Configure using `AMD_MODEL`.

**Inference endpoint:** Configure using `AMD_BASE_URL`.

**API credential:** Configure using `RADEON_API_KEY`.

## Local Setup

Requires Python 3.11 or newer.

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

Create a local `.env` file using `.env.example` as a reference.

```bash
uvicorn app:app --reload --port 8000
```

Test health:

```bash
curl http://localhost:8000/health
```

Test intent extraction:

```bash
curl -X POST http://localhost:8000/api/intent/extract \
  -H "Content-Type: application/json" \
  -d '{"text":"Transfer NGN 5000 to David"}'
```

## Security and Scope

This is a research and demonstration prototype.

- No real banking integrations
- No real money movement
- No production customer information
- No AI-generated authorisation
- No API credentials in browser code
- Synthetic transactions only

The local intent API is not production-hardened and must not be publicly deployed without additional security controls.

## Hackathon Demo

**Live application:** To be added after deployment.

**Video demonstration:** To be added.

**Presentation:** To be added.

## Roadmap

- Stronger structured-output validation and multilingual evaluation
- Independent security-policy evaluation suite
- Expanded prompt-injection and social-engineering test cases
- More comprehensive redaction and privacy controls
- Provider-independent AI model adapters

## License

MIT License, subject to verification of source-code ownership and third-party license obligations.

## Disclaimer

VoxGuard is an independent prototype for demonstrating secure AI system design. It is not affiliated with, endorsed by, or connected to any bank, and it does not execute real financial transactions.
