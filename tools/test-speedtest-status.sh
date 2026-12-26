#!/bin/sh
# A speed test that ends while its status is being read must show its result.
# Run in an OpenWrt container: docker run --rm -v $PWD:/w:ro openwrt/rootfs:x86-64 sh /w/tools/test-speedtest-status.sh
F=${1:-/w/package/alphawrt-speedtest/root/usr/share/rpcd/ucode/alphawrt-speedtest.uc}
mkdir -p /tmp/bin; O=/tmp/alphawrt-speedtest.json
# pidof: the test writes its result and ends just before the process list is read
printf '#!/bin/sh\n[ -e /tmp/ends ] && echo %s > %s\nexit 1\n' "'{\"state\":\"done\",\"upload\":170}'" $O > /tmp/bin/pidof; chmod +x /tmp/bin/pidof
st() { PATH=/tmp/bin:$PATH ucode -e 'print(loadfile(ARGV[0])()["alphawrt-speedtest"].status.call().state)' "$F"; }
r=0; t() { [ "$2" = "$3" ] && echo "ok   $1" || { echo "FAIL $1: got $2, want $3"; r=1; }; }
echo '{"state":"upload","progress":0.98}' > $O; touch /tmp/ends
t "ends while its status is read" "$(st)" done
rm /tmp/ends; echo '{"state":"upload","progress":0.5}' > $O
t "killed halfway" "$(st)" error
rm $O; t "never run" "$(st)" idle
exit $r
