# Shadow Mind — Business Requirements Document (BRD)

## 1. Project Goal

- Build a simple, reliable, real-time AI-powered interview assistant for mock interviews and online interviews where assistance is permitted.
- Automatically understand interview questions and generate accurate, relevant, immediately usable answers.
- Prioritize accuracy, speed, reliability, simplicity, and professional quality.

## 2. System Architecture

- Chrome Extension → Backend Server → Independent Web Application.
- Chrome extension handles remote audio, visible caption collection and explicit screenshot sharing.
- Backend server handles transcription, visual extraction, contextual understanding, and answer generation.
- Web application handles real-time answer presentation.
- Support desktop, mobile, and tablet browsers without requiring native applications.

## 3. Chrome Extension Requirements

- Target Google Meet, Zoom, and Microsoft Teams web clients in compatible Chromium browsers.
- Capture remote participants' audio with appropriate authorization.
- Collect available meeting transcripts and captions.
- Stream audio and transcripts to the backend in real time.
- Provide independent Speech and Vision controls and visible collection status.
- Allow separately authorized screenshots and capture from approved HTTPS origins in Chromium.
- Automatically recover from temporary connection interruptions.

## 4. Audio and Transcript Processing

- Use reliable platform transcripts as the primary input source.
- Offer separately authorized speech-to-text fallback when captions are unavailable, delayed, incomplete, or unreliable.
- Reconcile audio-derived and platform transcripts when necessary.
- Use AI to correct transcription errors and misrecognized technical terminology.
- Handle different accents, pronunciation, background noise, and imperfect audio.
- Preserve the speaker's intended meaning without inventing missing information.
- Prevent duplicate processing of the same conversation.

## 5. Intelligent Question Detection

- Automatically identify meaningful questions from continuous conversations.
- Recognize direct questions, indirect questions, and requests for explanations.
- Handle incomplete sentences and questions delivered in multiple parts.
- Maintain relevant conversation context throughout the session.
- Recognize follow-up questions and references to previous discussions.
- Filter irrelevant conversation, repeated inputs, and background speech.
- Handle ambiguous questions using contextual understanding and confidence assessment.

## 6. AI Answer Generation

- Generate accurate, relevant, and context-aware answers.
- Support technical, theoretical, coding, behavioral, and general interview questions.
- Adapt answer length and depth to question complexity.
- Generate natural, structured answers suitable for verbal communication.
- Avoid hallucinations, fabricated personal experiences, and unnecessary explanations.
- Stream answers progressively rather than waiting for the entire response.
- Support reliable error handling and fallback when AI services fail.

## 7. Independent Web Application

- Display detected questions and generated answers in real time.
- Provide a clean, responsive, distraction-free interface.
- Support authorized cross-device access through secure session pairing.
- Maintain current questions, answers, and relevant session history.
- Display connection and processing status.
- Automatically reconnect and recover missed responses.

## 8. Reliability, Security, and Privacy

- Minimize end-to-end processing latency.
- Prevent lost, duplicated, or incorrectly ordered messages.
- Ensure graceful recovery from network and service interruptions.
- Maintain secure communication and session isolation.
- Protect audio, transcripts, and personal information.
- Minimize unnecessary data collection and retention.
- Provide meaningful error messages and privacy-conscious operational logging.
- Respect participant consent and interview policies.

## 9. Implementation Procedure

1. Finalize requirements, architecture, and shared communication contracts.
2. Implement and validate extension-based remote audio and transcript capture.
3. Establish reliable real-time communication between all three components.
4. Implement transcript processing and authorized speech-to-text fallback.
5. Implement AI-based transcript correction and contextual question detection.
6. Implement context-aware answer generation and progressive streaming.
7. Implement the responsive web application and secure session pairing.
8. Implement reconnection, fallback, error handling, and recovery mechanisms.
9. Conduct end-to-end integration testing across supported platforms.
10. Conduct realistic mock interviews, accuracy testing, latency testing, and stress testing.
11. Resolve identified weaknesses, optimize performance, and finalize production deployment.

## 10. Final Acceptance Criteria

- Works reliably across validated meeting platforms.
- Continues functioning without native meeting transcripts when usable audio is available.
- Correctly understands imperfect transcripts and technical vocabulary in representative test scenarios.
- Reliably detects genuine questions and relevant follow-ups.
- Produces accurate, natural, context-aware answers.
- Delivers answers with sufficiently low latency for real-time interaction.
- Supports independent, authorized cross-device access.
- Recovers automatically from common temporary failures.
- Remains stable throughout extended interview sessions.
- Maintains a simple, secure, maintainable, and professional implementation.

Quantitative targets for latency, question detection accuracy, answer quality, and session reliability must be established and validated before production release. Platform compatibility and AI accuracy must be verified through testing rather than assumed.

## 11. Development Principles

- Functionality before additional features.
- Reliability before complexity.
- Accuracy before premature responses.
- Simplicity before overengineering.
- Measurable performance before assumptions.
- End-to-end validation before production release.
- No unnecessary microservices, native applications, or infrastructure.

## Ultimate Objective

Build a mature, dependable interview assistance system that understands questions despite imperfect input and consistently delivers relevant answers in real time, without unnecessary architectural or operational complexity.
