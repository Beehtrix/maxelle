-- Visited places on their way from a phone to one computer of the same person. A parcel is sealed
-- with a key from their pairing, which neither this database nor the cloud worker holds.
create table maxelle.visits (
  user_id text not null references maxelle.accounts on delete cascade,
  box text not null,
  -- The base64url of one parcel of 96 KiB with its nonce and tag. All are this long.
  sealed text not null check (length(sealed) = 131110),
  until timestamptz not null,
  primary key (user_id, box)
);
alter table maxelle.visits enable row level security;
revoke all on maxelle.visits from public, anon, authenticated;
