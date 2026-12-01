---
title: "Giving AI Access to a Data Warehouse With Whiskers"
date: 2026-12-01
description: "How I built an internal MCP server around approved analytics metrics, typed responses, and controlled access to Redshift."
summary: "How I built an internal MCP server around approved analytics metrics, typed responses, and controlled access to Redshift."
tags: ["AI", "MCP", "AWS", "Amazon Redshift", "Python", "Platform Engineering"]
---
I like LLMs. I also don't particularly like the idea of letting one invent arbitrary SQL against a production data warehouse.

Those two opinions are a big part of why I built Whiskers, an internal MCP server for querying approved analytics metrics through AI tools.

Connecting a model to Amazon Redshift was the relatively straightforward part. The harder work was deciding what the model should be allowed to do, making the responses predictable, and keeping the service usable when multiple people started making requests.

### A narrower interface

A model can write syntactically valid SQL that answers the wrong question. It might use the wrong definition of a metric, apply a filter that doesn't belong, or join datasets incorrectly.

Analytics makes this easy to miss. A dashboard will display the wrong number just as confidently as the right one.

I wanted a narrower interface. Whiskers works with explicitly defined metrics and dimensions instead of treating the warehouse as an unrestricted SQL playground. The model can request information within those definitions, but it doesn't get to decide what the organization's data means.

That still leaves room for the model to be useful. It just makes the valid operations more predictable.

### A Fact is a contract

Whiskers produces a constrained object I call a `Fact`. The output goes through JSON serialization and deserialization before being validated against a Pydantic model.

That gives the rest of the system a typed, predictable representation to work with. Each consumer doesn't need to interpret an arbitrary model-generated response on its own.

Of course, passing validation doesn't make a number correct. It can have exactly the right type and still be the wrong number. The metric definitions, dimension constraints, execution path, and validation contract have to work together.

The model can help select and request information. The authoritative definitions and access rules need to live outside it.

### Keeping the infrastructure boring

Whiskers runs in our AWS environment and queries Redshift. I also manage the infrastructure, permissions, deployments, monitoring, and operational behavior around it.

One complication is that warehouse latency isn't just query execution time. Requests can wait in Redshift's workload management queues. Metadata retrieval, processing, and validation add time on the application side too.

I keep reusable definition metadata in S3 and cache it within the Lambda execution environment where appropriate. That avoids fetching the same definitions on every request. It also means accounting for expiration, consistency, and fresh Lambda execution environments that don't have a populated cache.

Those details matter when measuring performance. A slow response doesn't tell me much until I know where the time went.

### Using agents to test the system

Part of my development workflow is an agent harness that can coordinate subagents to test applications. I use it to construct workloads, exercise request scenarios, and return results that I can compare with backend observations.

The harness can return hashes that help me check whether observed results agree with the corresponding backend data. That doesn't replace ground-truth tests for the business metrics. It's another way to catch unexpected differences while exploring the system's behavior.

For Whiskers, the useful questions include how latency changes under concurrent requests, how much time is spent in warehouse queues, and whether caching improves the measured request path. I also want to test stale definitions, invalid metric and dimension combinations, an overloaded warehouse, and attempts to access data outside a user's authorized scope.

Those are things to test, not outcomes I can assume because the normal request path works.

I find this more useful than only asking an agent to write more code. It helps me evaluate ideas, but I still have to decide what counts as evidence and whether the experiment actually tests what I think it does.

### Operating it after it ships

An internal tool still needs identity and access controls, user-scoped audit logging, monitoring, and a way to investigate unexpected behavior. Using an LLM as the interface doesn't remove any of that work.

When something goes wrong, I need to distinguish between an invalid model request, a contract validation failure, an infrastructure problem, and an overloaded warehouse. Those are different failures and should be observable as different failures.

### What I took from it

The most useful decision was to keep the model from becoming the source of truth. Explicit definitions, constrained operations, and a strict output contract make the system easier to reason about.

Performance work also needs measurements. It's easy to defend an architecture with a hypothetical workload. The useful question is whether that workload resembles the one people will actually put through it.

I like building tools that let people work with complicated systems without having to own every operational detail. With Whiskers, the interface makes approved analytics easier to access. The work behind it is making that access understandable, measurable, and controlled.
