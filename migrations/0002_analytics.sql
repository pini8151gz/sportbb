create table if not exists analytics_events (
  id serial primary key,
  sid text not null,
  vid text not null default '',
  ts timestamptz not null default now(),
  kind text not null,
  path text not null default '',
  label text not null default '',
  dur int not null default 0,
  ref text not null default '',
  device text not null default '',
  pwa boolean not null default false
);
create index if not exists analytics_events_ts_idx on analytics_events (ts desc);
create index if not exists analytics_events_sid_idx on analytics_events (sid);
create index if not exists analytics_events_kind_idx on analytics_events (kind);
create index if not exists analytics_events_path_idx on analytics_events (path);

create table if not exists analytics_sessions (
  sid text primary key,
  vid text not null default '',
  first_ts timestamptz not null default now(),
  last_ts timestamptz not null default now(),
  beats int not null default 0,
  dur int not null default 0,
  device text not null default '',
  ref text not null default '',
  pwa boolean not null default false,
  landing text not null default ''
);
create index if not exists analytics_sessions_last_idx on analytics_sessions (last_ts desc);
