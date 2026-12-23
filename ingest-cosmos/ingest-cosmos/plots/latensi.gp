# Variabel: FILE OUT ada
set terminal pdfcairo size 16cm,6cm font 'Helvetica,9'
set output OUT
set datafile separator "\t"
if (ada == 0) {
  unset border; unset tics; unset key
  set label 'Tidak ada data latensi pada populasi ini' at screen 0.5,0.5 center
  set xrange [0:1]
set yrange [0:1]
  plot 2 notitle
  exit
}
stats FILE using 4 nooutput
w = (STATS_max - STATS_min) / 10.0
if (w <= 0) { w = 1 }
bin(x) = w * floor(x / w) + w / 2.0
set boxwidth w * 0.9
set style fill solid 0.5
set grid y
set xlabel 'Latensi inferensi (mikrodetik)'
set ylabel 'Jumlah pesan'
set key off
plot FILE using (bin($4)):(1.0) smooth freq with boxes
