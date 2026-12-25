#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
# Copyright (C) 2026 Ken Marfilla
# Copyright (C) 2026 Razman Zaidi
"""Mock ACS for testing cwmpd (Digest challenge, credentials not checked): replays a fixed RPC script, checks each CPE
reply parses as XML and prints what came back. No auth.
Usage: mock_acs.py [port]   (then point cwmpd at it with CWMP_URL)"""
import sys, http.server, xml.etree.ElementTree as ET

NS = ('<soap-env:Envelope xmlns:soap-env="http://schemas.xmlsoap.org/soap/envelope/" '
      'xmlns:soap-enc="http://schemas.xmlsoap.org/soap/encoding/" '
      'xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" '
      'xmlns:cwmp="urn:dslforum-org:cwmp-1-0">')
def env(i, body):
    return (NS + f'<soap-env:Header><cwmp:ID soap-env:mustUnderstand="1">{i}</cwmp:ID></soap-env:Header>'
            f'<soap-env:Body>{body}</soap-env:Body></soap-env:Envelope>')
def strings(*names):
    return (f'<ParameterNames soap-enc:arrayType="xsd:string[{len(names)}]">'
            + ''.join(f'<string>{n}</string>' for n in names) + '</ParameterNames>')

IGD = 'InternetGatewayDevice.'
SCRIPT = [
    ('GetRPCMethods', '<cwmp:GetRPCMethods/>'),
    ('GPN root nextlevel', f'<cwmp:GetParameterNames><ParameterPath>{IGD}</ParameterPath><NextLevel>1</NextLevel></cwmp:GetParameterNames>'),
    ('GPN WANDevice full', f'<cwmp:GetParameterNames><ParameterPath>{IGD}WANDevice.1.</ParameterPath><NextLevel>0</NextLevel></cwmp:GetParameterNames>'),
    ('GPV optics+info', f'<cwmp:GetParameterValues>{strings(IGD+"WANDevice.1.X_SKYW_WANPONInterfaceConfig.", IGD+"DeviceInfo.UpTime", IGD+"LANDevice.1.Hosts.")}</cwmp:GetParameterValues>'),
    ('GPV unknown', f'<cwmp:GetParameterValues>{strings(IGD+"LANDevice.1.WLANConfiguration.1.SSID")}</cwmp:GetParameterValues>'),
    ('GPA', f'<cwmp:GetParameterAttributes>{strings(IGD+"DeviceInfo.SoftwareVersion")}</cwmp:GetParameterAttributes>'),
    ('SPA', f'<cwmp:SetParameterAttributes><ParameterList soap-enc:arrayType="cwmp:SetParameterAttributesStruct[1]"><SetParameterAttributesStruct><Name>{IGD}DeviceInfo.SoftwareVersion</Name><NotificationChange>1</NotificationChange><Notification>2</Notification><AccessListChange>0</AccessListChange><AccessList/></SetParameterAttributesStruct></ParameterList></cwmp:SetParameterAttributes>'),
    ('GPV flood (refused)', f'<cwmp:GetParameterValues>{strings(*[""] * 9000)}</cwmp:GetParameterValues>'),
    ('GPA flood (refused)', f'<cwmp:GetParameterAttributes>{strings(*[""] * 9000)}</cwmp:GetParameterAttributes>'),
    ('SPV flood (refused)', '<cwmp:SetParameterValues><ParameterList>' + '<ParameterValueStruct><Name>x</Name><Value>1</Value></ParameterValueStruct>' * 9000 + '</ParameterList></cwmp:SetParameterValues>'),
    ('SPV interval (refused)', f'<cwmp:SetParameterValues><ParameterList soap-enc:arrayType="cwmp:ParameterValueStruct[1]"><ParameterValueStruct><Name>{IGD}ManagementServer.PeriodicInformInterval</Name><Value xsi:type="xsd:unsignedInt">3600</Value></ParameterValueStruct></ParameterList><ParameterKey>mock-1</ParameterKey></cwmp:SetParameterValues>'),
    ('SPV password (refused)', f'<cwmp:SetParameterValues><ParameterList soap-enc:arrayType="cwmp:ParameterValueStruct[2]"><ParameterValueStruct><Name>{IGD}ManagementServer.ConnectionRequestPassword</Name><Value xsi:type="xsd:string">hunter2</Value></ParameterValueStruct><ParameterValueStruct><Name>{IGD}LANDevice.1.WLANConfiguration.1.SSID</Name><Value xsi:type="xsd:string"><![CDATA[a<b]setssid]]></Value></ParameterValueStruct></ParameterList><ParameterKey>mock-2</ParameterKey></cwmp:SetParameterValues>'),
    ('Download (refused)', '<cwmp:Download><CommandKey>fw</CommandKey><FileType>1 Firmware Upgrade Image</FileType><URL>ftp://urluser:urlpass@example.invalid/fw.bin</URL><Username xsi:type="xsd:string">fileuser</Username><Password><![CDATA[filepass]]></Password><FileSize>1</FileSize><TargetFileName/><DelaySeconds>0</DelaySeconds><SuccessURL/><FailureURL/></cwmp:Download>'),
    ('Reboot (refused)', '<cwmp:Reboot><CommandKey>r</CommandKey></cwmp:Reboot>'),
    ('FactoryReset (refused)', '<cwmp:FactoryReset/>'),
    ('AddObject (refused)', f'<cwmp:AddObject><ObjectName>{IGD}WANDevice.1.WANConnectionDevice.</ObjectName><ParameterKey/></cwmp:AddObject>'),
    ('Bogus method', '<cwmp:FrobnicateWidget/>'),
]

step = -1
class H(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_POST(self):
        global step
        body = self.rfile.read(int(self.headers.get('Content-Length') or 0)).decode()
        if not self.headers.get('Authorization', '').startswith('Digest '):
            # like the real ACS: challenge first (curl --digest probes with an empty POST)
            self.send_response(401)
            self.send_header('WWW-Authenticate', 'Digest realm="ACS", nonce="abc", algorithm=MD5, qop="auth"')
            self.send_header('Content-Length', '0'); self.end_headers(); return
        if body.strip():
            try:
                root = ET.fromstring(body)
                b = root.find('{http://schemas.xmlsoap.org/soap/envelope/}Body')[0]
                tag = b.tag.split('}')[1]
            except Exception as e:
                tag = f'!! XML PARSE ERROR {e}'
            label = 'Inform' if step < 0 else (SCRIPT[step-1][0] if step > 0 else '?')
            print(f'\n=== reply to [{label}] -> {tag}')
            print(body[:3000])
        if 'cwmp:Inform>' in body or '<cwmp:Inform' in body:
            step = 0
            out = env('1', '<cwmp:InformResponse><MaxEnvelopes>1</MaxEnvelopes></cwmp:InformResponse>')
        elif step < len(SCRIPT):
            out = env(f'r{step}', SCRIPT[step][1]); step += 1
        else:
            self.send_response(204); self.end_headers(); print('\n=== session end (204)'); return
        data = out.encode()
        self.send_response(200)
        self.send_header('Content-Type', 'text/xml; charset="utf-8"')
        # "cut": the first request breaks off before its end
        cut = step == 1 and sys.argv[2:] == ['cut']
        self.send_header('Content-Length', str(len(data) + (500 if cut else 0)))
        self.end_headers(); self.wfile.write(data)
        if cut: self.close_connection = True

http.server.HTTPServer(('127.0.0.1', int(sys.argv[1]) if len(sys.argv) > 1 else 18080), H).serve_forever()
