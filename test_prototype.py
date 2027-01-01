import json
import subprocess
import tempfile
import time
import unittest
import wave
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

import numpy as np

import app
from counter import FULL_FRAME, STYLES, Counter, Look, Moment
from motion import cycles, visual_cycles, head_cycles, combine, cadence_rate, analyze
from reel import FPS, SHAPES, ff, segment, counter_marks, moments, plan, render, soundtrack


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

    def test_head_helps_when_arms_are_hidden(self):
        trace = [150]*8 + ([60]*6+[150]*6)*5
        frames = [[v, 255-v] for v in trace]
        # Arms seen now and then, and no help in telling up from down.
        arms = [(70 if i%2 else 140) if i%24 < 6 else None for i in range(len(trace))]
        heads = [.3 if v == 150 else .5 for v in trace]
        none = [None]*len(trace)
        self.assertEqual(visual_cycles(frames, arms, none), [])
        self.assertEqual(len(visual_cycles(frames, arms, none, heads)), 5)
        self.assertEqual(combine([], [1,2,3,4], [2], [], .3), [1,2,3,4])
        self.assertEqual(combine([], [1,2,3,4], [2], [], .9), [2])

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


    def test_plan_keeps_length_and_total(self):
        def clip(count, length):
            return dict(id='x', count=count, duration=length, marks=[(i+1)*length/(count+1) for i in range(count)])
        for lengths in ([4], [20,25,35], [3,90,8], [40]*25, [12]*70):
            clips = [clip(7, n) for n in lengths]
            for seconds in (30,40,50,60):
                for mode in ('highlights','timelapse'):
                    cuts = plan(clips, seconds, mode)
                    self.assertLessEqual(sum(c['frames'] for c in cuts)/FPS, seconds)
                    seen = [m.reps for c in cuts for m in moments(c, 7*len(clips))]
                    self.assertEqual(seen, sorted(seen))
                    self.assertEqual(seen[-1], 7*len(clips))
        # The worked example in plan.md: 12 + 8 + 5 ends at 25 and never restarts.
        cuts = plan([clip(12,60), clip(8,60), clip(5,60)], 30, 'highlights')
        self.assertEqual([c['base'] for c in cuts], [0,12,20])
        self.assertEqual(list(moments(cuts[-1], 25))[-1].reps, 25)

    def test_every_counter_design(self):
        for style in STYLES:
            for W, H in SHAPES.values():
                for total, size, position in ((9,'small','top'), (64,'medium','middle'), (12345,'large','bottom')):
                    counter = Counter(Look(style=style, size=size, position=position, title='Morning'), total, W, H)
                    self.assertGreaterEqual(min(counter.x, counter.y), 0)
                    self.assertLessEqual(counter.x+counter.w, W)
                    self.assertLessEqual(counter.y+counter.h, H)
                    for since in (0, .1, 9):
                        pixels = counter.draw(Moment(reps=total, before=total-1, since=since, total=total))
                        self.assertGreater(pixels[...,3].max(), 200)
                    if style not in FULL_FRAME:     # nothing may be cut off at the edge of its box
                        self.assertLess(max(pixels[0,:,3].max(), pixels[:,0,3].max(), pixels[:,-1,3].max()), 40)

    def test_sounds_follow_the_counter(self):
        clip = dict(id='x', count=3, duration=6, marks=[1,3,5], audio=False)
        cuts = plan([clip], 30, 'timelapse')
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/'a.wav'
            soundtrack(cuts, Path(tmp), path, True, False)
            with wave.open(str(path)) as w:
                sound = np.abs(np.frombuffer(w.readframes(w.getnframes()), '<i2').reshape(-1,2)[:,0].astype(int))
        for t in (1,3,5):
            self.assertLess(sound[int((t-.1)*48000):int((t-.005)*48000)].max(), 50)
            self.assertGreater(sound[int(t*48000):int((t+.02)*48000)].max(), 3000)

    def test_picture(self):
        """Full HD size, whole clip visible, black or blurred space, true colours."""
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root/'a').mkdir()
            ff('-f','lavfi','-i','color=0xc03020:s=640x360:d=2:r=30','-vf','scale=out_color_matrix=bt709,format=yuv420p',
               '-colorspace','bt709','-f','mp4',root/'a'/'original')
            clip = dict(id='a', count=1, duration=2, marks=[1], w=640, h=360, fps=30, time=None, audio=False, hdr=False)
            def corner(shape, blur):
                out = root/'out.mp4'
                render(root, [clip], Look(style='ring', position='middle'), out, shape, blur=blur)
                W, H = SHAPES[shape]
                raw = subprocess.check_output(['ffmpeg','-v','error','-ss','1.5','-i',str(out),'-frames:v','1',
                                               '-f','rawvideo','-pix_fmt','rgb24','-'])
                frame = np.frombuffer(raw, np.uint8).reshape(H, W, 3).astype(int)
                return frame[H//2, 20], frame[20, 20]
            red = np.array([0xc0,0x30,0x20])
            body, space = corner('vertical', False)
            self.assertLess(abs(body-red).max(), 10)
            self.assertLess(space.max(), 8)
            body, space = corner('landscape', True)
            self.assertLess(abs(space-red).max(), 10)
            self.assertGreater(corner('vertical', True)[1][0], 100)


class Studio(unittest.TestCase):
    """The reel through the web interface, with made-up videos and a stand-in detector."""

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)/'home'
        self.root.mkdir()
        self.src = Path(folder.name)
        for target, value in (('ROOT', self.root), ('analyze', lambda *a: ([.3,.6], ''))):
            p = patch.object(app, target, value)
            p.start()
            self.addCleanup(p.stop)
        app.job.clear()
        self.client = app.app.test_client()

    def post(self, url, status=200, **body):
        res = self.client.post(url, json=body, headers={'X-Rep365':'1'})
        self.assertEqual(res.status_code, status, res.get_json())
        return res.get_json()

    def act(self, action, status=200, **body):
        return self.post('/reel/update', status, action=action, **body)

    def video(self, name, when=None, color='blue'):
        path = self.src/name
        ff('-f','lavfi','-i',f'color={color}:s=320x180:d=1',
           *(['-metadata','creation_time='+datetime.fromtimestamp(when, timezone.utc).isoformat()] if when else []), path)
        return path

    def add(self, path, status=200):
        with path.open('rb') as f:
            res = self.client.post('/reel/clips', data={'video':f,'modified':'1700000000000'}, headers={'X-Rep365':'1'})
        self.assertEqual(res.status_code, status, res.get_json())
        return res.get_json()

    def names(self):
        return [Path(c['name']).stem for c in self.client.get('/reel').get_json()['clips']]

    def fill(self):
        now = time.time()//1
        for name, when, color in (('late',now-60,'red'), ('early',now-7200,'blue'), ('middle',now-3600,'green')):
            data = self.add(self.video(name+'.mp4', when, color))
        self.assertEqual(data['clips'], [])
        data = self.act('decide', keep={c['id']:None for c in data['pending']}, drop=[])
        for c in data['clips']:
            data = self.act('analyze', id=c['id'])
        return data

    def test_order_drag_and_time(self):
        data = self.fill()
        self.assertEqual(self.names(), ['early','middle','late'])
        ids = [c['id'] for c in data['clips']]
        self.act('order', ids=ids[::-1])
        self.assertEqual(self.names(), ['late','middle','early'])
        self.act('order', 409, ids=ids[:2])
        self.act('time', id=ids[0], time=data['clips'][2]['time']+10)
        self.assertTrue(self.client.get('/reel').get_json()['dragged'])
        self.act('sort')
        self.assertEqual(self.names(), ['middle','late','early'])
        self.act('remove', id=ids[1])
        self.act('restore', id=ids[1])
        self.assertEqual(self.names(), ['middle','late','early'])

    def test_missing_date_must_be_settled(self):
        path = self.video('undated.mp4')
        clip = self.add(path)['pending'][0]
        self.assertIsNone(clip['time'])
        self.assertEqual(clip['guess'], 1700000000)
        self.add(path, 409)
        self.act('decide', 400, keep={clip['id']:None}, drop=[])
        self.assertEqual(len(self.client.get('/reel').get_json()['pending']), 1)
        self.act('decide', keep={}, drop=[clip['id']])
        self.assertFalse((self.root/clip['id']).exists())
        clip = self.add(path)['pending'][0]
        self.assertEqual(self.act('decide', keep={clip['id']:1750000000}, drop=[])['clips'][0]['time'], 1750000000)

    def test_confirm_render_and_new(self):
        data = self.fill()
        ids = [c['id'] for c in data['clips']]
        self.post('/reel/render', 400, orientation='vertical', revision=data['revision'])
        self.act('count', id=ids[0], count=5)
        data = self.act('confirm', counts={ids[0]:5, ids[1]:2, ids[2]:2})
        self.post('/reel/render', 409, orientation='vertical', revision=data['revision']-1)
        self.act('settings', 400, values={'style':'nope'})
        data = self.act('settings', values={'rep_sounds':True,'original_audio':True,'style':'split-flap'})
        self.post('/reel/render', orientation='landscape', revision=data['revision'])
        self.act('sort', 409)
        end = time.time()+60
        while (data := self.client.get('/reel').get_json())['job']['state'] == 'running' and time.time() < end:
            time.sleep(.1)
        self.assertEqual(data['job']['state'], 'done')
        made = data['exports']['landscape']
        self.assertEqual((made['w'],made['h'],made['stale']), (1920,1080,False))
        self.assertTrue(app.probe(self.root/made['name'])['audio'])
        self.assertTrue(self.act('count', id=ids[0], count=6)['exports']['landscape']['stale'])
        # A copy that an older day record still lists must survive.
        (self.root/'2026-12-30.json').write_text(json.dumps({'clips':[{'id':ids[1]}]}))
        data = self.act('new')
        self.assertEqual((data['clips'],data['exports']), ([],{}))
        self.assertEqual([(self.root/i).exists() for i in ids], [False,True,False])
        self.assertTrue((self.root/made['name']).exists())

    def test_opens_the_older_day_record(self):
        key = 'a'*64
        (self.root/key).mkdir()
        self.video('old.mp4').replace(self.root/key/'original')
        old = dict(id=key, name='old.mp4', duration=1, marks=[.5], count=1, confirmed=True, warning='', time=1750000000)
        (self.root/'2026-12-31.json').write_text(json.dumps(dict(date='2026-12-31', day=1, mode='timelapse', clips=[old])))
        data = self.client.get('/reel').get_json()
        self.assertEqual((data['clips'][0]['w'],data['clips'][0]['counted'],data['settings']['mode']), (320,True,'timelapse'))
        self.act('new')
        self.assertFalse((self.root/key).exists())
        self.assertEqual(self.client.get('/reel').get_json()['clips'], [])

    def test_only_this_computer(self):
        self.assertEqual(self.client.get('/', headers={'Host':'192.168.1.5'}).status_code, 403)
        self.assertEqual(self.client.post('/reel/update', json={'action':'new'}).status_code, 403)

    def test_real_detector_runs(self):
        with patch.object(app, 'analyze', analyze):
            clip = self.add(self.video('still.mp4', time.time()))['pending'][0]
            self.act('decide', keep={clip['id']:None}, drop=[])
            clip = self.act('analyze', id=clip['id'])['clips'][0]
        self.assertTrue(clip['counted'])
        self.assertNotIn('failed', clip['warning'])


if __name__ == '__main__':
    unittest.main()
