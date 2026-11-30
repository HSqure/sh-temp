#!/usr/bin/env python3
"""Download actual ZSSS METAR observations, aggregate Shanghai-local OHLC."""
import argparse, csv, io, json, math, statistics, sys, time, urllib.request, urllib.parse
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT=Path(__file__).resolve().parent
TZ=ZoneInfo('Asia/Shanghai')
UTC=timezone.utc
PERIODS=('1H','2H','4H','D','W','M','Y')
HISTORY_START_YEAR=2014
BASE='https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py'

def local(s):
    d=datetime.fromisoformat(s.replace('Z','+00:00'))
    return d.replace(tzinfo=TZ) if d.tzinfo is None else d.astimezone(TZ)

def atomic(path, s):
    path.parent.mkdir(parents=True,exist_ok=True)
    tmp=path.with_suffix(path.suffix+'.tmp'); tmp.write_text(s,encoding='utf-8'); tmp.replace(path)

def parse_csv(text, tz=UTC, station=None):
    lines=[s for s in text.splitlines() if s.strip() and not s.startswith('#')]
    if not lines: raise ValueError('CSV response is empty')
    r=csv.DictReader(io.StringIO('\n'.join(lines)))
    names=r.fieldnames or []
    tk=next((k for k in ('valid','time','timestamp','datetime') if k in names),None)
    vk=next((k for k in ('tmpf','tmpc','temperature','temperature_2m') if k in names),None)
    if not tk or not vk: raise ValueError('Invalid CSV header: '+str(names))
    out={}
    for row in r:
        if station and row.get('station') and row['station']!=station: continue
        try:
            t=datetime.fromisoformat(row[tk].replace('Z','+00:00'))
            t=(t.replace(tzinfo=tz) if t.tzinfo is None else t).astimezone(TZ)
            v=float(row[vk]); v=(v-32)*5/9 if vk=='tmpf' else v
            if math.isfinite(v) and -80<=v<=65: out[t]=round(v,3)
        except (ValueError,TypeError,AttributeError): continue
    return sorted(out.items())

def request(url):
    for attempt in range(4):
        try:
            req=urllib.request.Request(url,headers={'User-Agent':'SH-TEMP educational weather chart/1.0'})
            with urllib.request.urlopen(req,timeout=100) as r: return r.read().decode('utf-8-sig')
        except Exception as e:
            print(f'  request {attempt+1}/4: {e}',file=sys.stderr)
            if attempt==3: raise
            time.sleep(3*2**attempt)

def download(start,end,station,refresh):
    cur=start; all_obs={}; urls=[]
    while cur<end:
        stop=min(end,datetime(cur.year+1,1,1,tzinfo=TZ))
        q={'station':station,'data':'tmpf','sts':cur.astimezone(UTC).isoformat().replace('+00:00','Z'),'ets':stop.astimezone(UTC).isoformat().replace('+00:00','Z'),'tz':'UTC','format':'onlycomma','latlon':'no','elev':'no','missing':'M','direct':'no','report_type':'3,4'}
        url=BASE+'?'+urllib.parse.urlencode(q); urls.append(url)
        # Completed historical years reuse cache; active/truncated year always refreshes.
        cache=ROOT/'cache'/f'{station}_{cur:%Y%m%dT%H%M}_{stop:%Y%m%dT%H%M}.csv'
        closed=stop<=datetime(datetime.now(TZ).year,1,1,tzinfo=TZ)
        if cache.exists() and closed and not refresh:
            txt=cache.read_text(); print('CACHE',cache.name)
        else:
            print('GET',cur.isoformat(),stop.isoformat(),flush=True); txt=request(url); time.sleep(1.2)
        obs=parse_csv(txt,station=station)
        obs=[(t,v) for t,v in obs if cur<=t<stop]
        if not obs: raise RuntimeError(f'No valid station observations in {cur} .. {stop}')
        atomic(cache,txt); all_obs.update(obs); print(f'  {len(obs):,} observations')
        cur=stop
    return sorted(all_obs.items()),urls

def bucket(t,p):
    d=t.replace(hour=0,minute=0,second=0,microsecond=0)
    if p=='Y': return d.replace(month=1,day=1)
    if p=='M': return d.replace(day=1)
    if p=='W': return d-timedelta(days=d.weekday())
    if p=='D': return d
    h=int(p[:-1]); return d+timedelta(hours=t.hour//h*h)

def next_bucket(t,p):
    if p=='Y': return t.replace(year=t.year+1)
    if p=='M': return t.replace(year=t.year+(t.month==12),month=t.month%12+1)
    return t+timedelta(hours={'W':168,'D':24,'1H':1,'2H':2,'4H':4}[p])

def aggregate(obs,p,start,end):
    groups={}
    for t,v in obs:
        if start<=t<end: groups.setdefault(bucket(t,p),[]).append((t,v))
    out=[]; k=bucket(start,p); cutoff=min(end,obs[-1][0]) if obs else start
    while k<end:
        stop=next_bucket(k,p); rows=groups.get(k,[])
        row={'time':int(k.timestamp()),'n':len(rows),'partial':k<start or stop>end}
        if rows:
            vals=[v for _,v in rows]; hours=len({bucket(t,'1H') for t,_ in rows}); expected=int((stop-k).total_seconds()/3600)
            row.update(open=vals[0],high=max(vals),low=min(vals),close=vals[-1],hours=hours,expectedHours=expected,coverage=round(hours/expected,4),first=int(rows[0][0].timestamp()),last=int(rows[-1][0].timestamp()))
        out.append(row); k=stop
        if k>cutoff: break
    return out

def build(obs,start,end,target,meta):
    if not obs: raise ValueError('No valid observations')
    all_periods={p:aggregate(obs,p,start,end) for p in PERIODS}
    for p,rows in all_periods.items():
        good=sum('close' in r for r in rows); print(f'{p}: {good} observed candles, {len(rows)-good} empty buckets')
    payload={'meta':dict(meta,timezone='Asia/Shanghai',targetYear=target,requestedStart=start.isoformat(),requestedEndExclusive=end.isoformat(),first=obs[0][0].isoformat(),last=obs[-1][0].isoformat(),observations=len(obs)), 'periods':all_periods}
    atomic(ROOT/'public/data/market.json',json.dumps(payload,ensure_ascii=False,separators=(',',':'),allow_nan=False))
    atomic(ROOT/'cache/observations.csv','time,temperature\n'+''.join(f'{t.isoformat()},{v}\n' for t,v in obs))
    print('Written public/data/market.json')

def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--year',type=int,default=2026)
    ap.add_argument('--warmup-years',type=int,help='Years before target to fetch (default: since 2014)')
    ap.add_argument('--end',help='Shanghai local exclusive end, e.g. 2026-12-01')
    ap.add_argument('--station',default='ZSSS'); ap.add_argument('--refresh',action='store_true')
    ap.add_argument('--csv',type=Path,help='Use downloaded IEM CSV or timestamp/temperature CSV instead of network')
    ap.add_argument('--csv-timezone',default='UTC',help='Timezone for naive CSV timestamps')
    a=ap.parse_args()
    if a.warmup_years is not None and a.warmup_years<0: ap.error('Warmup years must be non-negative')
    start_year=min(HISTORY_START_YEAR,a.year) if a.warmup_years is None else a.year-a.warmup_years
    start=datetime(start_year,1,1,tzinfo=TZ)
    now=datetime.now(TZ); end=min(datetime(a.year+1,1,1,tzinfo=TZ),now)
    if a.end: end=min(end,local(a.end))
    if end<=start: ap.error('End must follow start')
    if a.csv:
        obs=parse_csv(a.csv.read_text(encoding='utf-8-sig'),ZoneInfo(a.csv_timezone)); urls=[]; source='Imported CSV: '+a.csv.name
    else:
        obs,urls=download(start,end,a.station,a.refresh); source='IEM METAR / ASOS (routine + special)'
    obs=[(t,v) for t,v in obs if start<=t<end]
    if not any(t.year==a.year for t,v in obs): raise RuntimeError('No observations in target year')
    build(obs,start,end,a.year,{'station':a.station,'source':source,'urls':urls,'generatedAt':now.isoformat()})

if __name__=='__main__':
    try: main()
    except Exception as e: print('ERROR:',e,file=sys.stderr); sys.exit(1)
