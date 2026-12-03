-- Two five-connection Evolution processes overlap during a Render rollout.
-- This bounded budget avoids failure to load WhatsApp instances during handover.
ALTER ROLE contact_evolution CONNECTION LIMIT 10;
