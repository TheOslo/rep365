import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import app
from motion import cycles, visual_cycles, head_cycles, combine, cadence_rate, analyze
from reel import ff, segment, counter_marks


class Prototype(unittest.TestCase):
    def test_speed_selection(self):
        for period, expected in [(60,12),(24,30),(10,60)]:
            frames = [[255 if i%period < period//2 else 0] for i in range(240)]
            self.assertEqual(cadence_rate(frames),expected)
        self.assertEqual(cadence_rate([[100]]*240),12)

    def test_speed_timestamps(self):
        for rate in (12,30,60):
            with patch('motion.scan_rate',return_value=rate), patch(
                    'motion.analyze_frames',return_value=([rate/12,rate/6],'')) as detect:
                marks,_ = analyze('preview', 'model', 'original')
                self.assertEqual(marks,[1,2])
                detect.assert_called_once_with('preview' if rate==12 else 'original','model',rate)

    def test_head_motion(self):
        top, bottom = [.1]*6, [.5]*6
        marks = head_cycles(top + bottom + top + bottom*4 + top)
        self.assertEqual(len(marks), 2)
        self.assertEqual(head_cycles(top + bottom + [None]*10 + top), [])
        self.assertEqual(head_cycles(top + [.11]*6 + top), [])

    def test_head_recovers_gaps_not_setup(self):
        visual = [3, 4, 7, 8]
        head = [1, 2, 3.1, 4.1, 5, 6, 7.1, 8.1, 9]
        self.assertEqual(combine(visual, head, [], []), [3,4,5,6,7,8])
        self.assertEqual(combine(visual, [1, 2, 5, 6], [], []), visual)
        self.assertEqual(combine(visual, [], [], []), visual)

    def test_visual_motion_and_corrected_counter(self):
        trace = [150]*8 + ([60]*6+[150]*6)*5
        frames = [[v, 255-v] for v in trace]
        self.assertEqual(len(visual_cycles(frames, trace, [None]*len(trace))),5)
        for marks in ([],[2],[1,3,4],[1,2,3,4,5,6]):
            times = counter_marks(dict(duration=8,marks=marks,count=5))
            self.assertEqual(len(times),5)
            self.assertTrue(all(0 < a < b < 8 for a,b in zip(times,times[1:])))

    def test_slow_finish(self):
        self.assertEqual(len(cycles([170]*12+[80]*60+[170]*12)),1)
        self.assertEqual(len(cycles([170]*12+[80]*12+[170]*12+[80]*12+[170]*12)),2)
        self.assertEqual(cycles([170]*12+[80]*12),[])
        self.assertEqual(cycles([170]*12+[80]*12+[None]*20+[170]*12),[])

    def test_highlights(self):
        c = dict(duration=30,marks=[5,12,27])
        self.assertEqual(segment(c,10,'timelapse'),(0,30,3))
        self.assertEqual(segment(c,10,'highlights')[0],12)

    def test_pipeline(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(app,'ROOT',Path(tmp)):
            client = app.app.test_client()
            url = '/day/2026-12-31'
            headers = {'X-Rep365':'1'}
            def post(action,**kw):
                return client.post(url+'/update',json=dict(revision=data['revision'],action=action,**kw),headers=headers)
            for i,color in enumerate(['blue','red']):
                source = Path(tmp)/f'{i}.mp4'
                ff('-f','lavfi','-i',f'color={color}:s=320x180:d=1',source)
                def upload():
                    with source.open('rb') as f:
                        return client.post(url+'/import',data={'video':f,'modified':str(2000-i)},headers=headers)
                data = upload().get_json()
                self.assertEqual(upload().status_code,409)
                self.assertNotIn('unavailable',data['clips'][0]['warning'])
                self.assertEqual(post('export').status_code,400)
                data = post('confirm',id=data['clips'][0]['id'],count=i+2).get_json()
            self.assertEqual([c['count'] for c in data['clips']],[3,2])
            data = post('export').get_json()
            self.assertGreater(app.probe(Path(tmp)/data['export'])[0],3)
            self.assertEqual(client.get(url).get_json(),data)
            data = post('up',id=data['clips'][1]['id']).get_json()
            self.assertIsNone(data['export'])
