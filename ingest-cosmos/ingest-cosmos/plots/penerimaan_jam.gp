# Variabel: FILE OUT ada
set terminal pdfcairo size 16cm,6cm font 'Helvetica,9'
set output OUT
set datafile separator "\t"
if (ada == 0) {
  unset border; unset tics; unset key
  set label 'Tidak ada data penerimaan pada populasi ini' at screen 0.5,0.5 center
  set xrange [0:1]
set yrange [0:1]
  plot 2 notitle
  exit
}
set grid
set key outside right
set xdata time
set timefmt '%s'
set format x '%d/%m %Hh'
set xlabel 'Jam (UTC)'
set ylabel 'Jumlah pesan per jam'
plot FILE using 1:2 with linespoints pt 7 title 'Diterima', \
     FILE using 1:3 with linespoints pt 5 title 'Ditolak', \
     FILE using 1:4 with linespoints pt 9 title 'Duplikat'
