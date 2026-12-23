# Variabel dari baris perintah: FILE OUT ada NGAS NAMA SATUAN
set terminal pdfcairo size 16cm,7cm font 'Helvetica,9'
set output OUT
set datafile separator "\t"
if (ada == 0) {
  unset border; unset tics; unset key
  set label 'Tidak ada data inferensi pada populasi ini' at screen 0.5,0.5 center
  set xrange [0:1]
set yrange [0:1]
  plot 2 notitle
  exit
}
set grid
set key outside right
set xdata time
set timefmt '%s'
set format x '%H:%M'
set xlabel 'Waktu (UTC)'
set ylabel SATUAN
plot for [i=1:NGAS] FILE using 1:(column(4+i)) with linespoints pt 7 ps 0.4 title word(NAMA,i)
