import unittest
from datetime import datetime
from fetch import parse_csv, aggregate, local, bucket, TZ

class Tests(unittest.TestCase):
    def test_csv_timezone_and_duplicates(self):
        rows=parse_csv('station,valid,tmpf\nZSSS,2025-12-31 16:00,32\nZSSS,2025-12-31 16:30,50\nZSSS,2025-12-31 16:30,41\nZSSS,2025-12-31 17:00,M\n')
        self.assertEqual([(t.hour,t.minute,v) for t,v in rows],[(0,0,0),(0,30,5)])
        self.assertEqual(rows[0][0].year,2026)
    def test_ohlc_and_missing(self):
        start=local('2026-01-01'); end=local('2026-01-02')
        rows=[(local(t),v) for t,v in [('2026-01-01T00:00',10),('2026-01-01T00:30',7),('2026-01-01T01:00',12),('2026-01-01T01:30',9),('2026-01-01T04:00',3)]]
        a=aggregate(rows,'2H',start,end)
        self.assertEqual([a[0][k] for k in ['open','high','low','close']],[10,12,7,9])
        self.assertEqual(a[0]['coverage'],1)
        self.assertEqual(a[1]['n'],0)
        self.assertEqual(a[2]['coverage'],0.5)
        for p in ['4H','D','W','M']:
            b=aggregate(rows,p,start,end)[0];self.assertEqual(b['high'],12);self.assertIn('open',b);self.assertIn('close',b)
        self.assertEqual(bucket(start,'W').isoformat(),'2025-12-29T00:00:00+08:00')
        self.assertEqual(bucket(start,'M').day,1)

    def test_observations_can_end_before_a_closed_bucket_boundary(self):
        start = local('2026-01-01T20:00')
        end = local('2026-01-01T22:08')
        rows = [(start, 16), (local('2026-01-01T21:30'), 13)]
        candle, = aggregate(rows, '2H', start, end)
        self.assertFalse(candle['partial'])

    def test_incomplete_bucket_is_partial_with_full_hourly_coverage(self):
        start = local('2026-01-01T20:00')
        end = local('2026-01-01T21:45')
        rows = [(start, 16), (local('2026-01-01T21:30'), 13)]
        candle, = aggregate(rows, '2H', start, end)
        self.assertEqual((candle['partial'], candle['coverage']), (True, 1))

    def test_yearly_candles_respect_local_new_year_and_leap_year(self):
        start = local('2024-01-01')
        observations = [(start, 2), (local('2024-07-25'), 39), (local('2024-12-31T15:30Z'), 7),
                        (local('2024-12-31T16:30Z'), 8)]
        previous, active = aggregate(observations, 'Y', start, local('2025-02-01'))
        self.assertEqual([previous[k] for k in ('open', 'high', 'low', 'close')], [2, 39, 2, 7])
        self.assertEqual((previous['expectedHours'], previous['partial']), (366 * 24, False))
        self.assertEqual((active['open'], active['partial']), (8, True))
if __name__=='__main__': unittest.main()
