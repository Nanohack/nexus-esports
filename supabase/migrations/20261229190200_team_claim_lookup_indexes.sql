create index team_name_claims_owner_idx on nexus_private.team_name_claims(owner_id);
create index team_name_claims_squad_idx on nexus_private.team_name_claims(squad_id) where squad_id is not null;
