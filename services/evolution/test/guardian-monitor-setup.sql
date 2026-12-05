BEGIN;
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE contact_evolution;
CREATE SCHEMA evolution;
CREATE TABLE evolution."Instance"(id text PRIMARY KEY,"connectionStatus" text);
