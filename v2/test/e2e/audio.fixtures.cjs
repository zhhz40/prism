// Two tiny real MP3 files (base64, mono 22.05 kHz, 32 kbit/s) for test/e2e/audio.cjs: the format SPEC 6.14 names for
// recorded takes, with the encoder delay and padding every MP3 has. Made once with ffmpeg (not needed to run the test):
//   tone   0.3 s of 600 Hz:   ffmpeg -f lavfi -i "sine=frequency=600:duration=0.3:sample_rate=22050"
//            -af "volume=-4dB,afade=t=in:d=0.01,afade=t=out:st=0.28:d=0.02" -ac 1 -c:a libmp3lame -b:a 32k -write_xing 0 -id3v2_version 0
//   noise  0.6 s of white noise: ffmpeg -f lavfi -i "anoisesrc=color=white:duration=0.6:sample_rate=22050:amplitude=0.3:seed=7"
//            -ac 1 -c:a libmp3lame -b:a 32k -write_xing 0 -id3v2_version 0
const tone = [
  '//NAxAASyLoYAVpgAa9PG3/a2uct2YMKCg5ghxonByqh0IBRBNPRPf7PnVBz44NU6cM1pcIFyKqytQNdYDAaA0EQSDAwMDw/Xr169evvdwAAAAADw8PD0iqWsljT0/5akwDQrAQAaYH/',
  '80LEDxT4siwBnuAA2BHVMDoL8wHAYTROPUMQw848SCzzBNZINH1O82KvCJw0Rkb3mMROhSaqOwK1REBH8fSxDVO7P/+Fixqm7VywxLBIf+RV///kqjQoAEg4AlMACALzAOgA0wAUAcP/',
  '80DEFxmi+hQB3ygAAfwRwwVMDeMD1C3jBDm2wwyYQCMMDB5jBPAbEwWICAEgnUwEkAUMANAFggAejT0uqAw////o3///+/9//Xr/////b9f6+2v9uv9v/j/r/qX//+TLckBIBCNNA//z',
  'QsQLFXB6EADP+GSBs97DAYAFUwL0DAMHcCxzQtVV0yMYHzMFPADDBabNH4Y3zRjIgtMDgRFVnUM1uWuaaaaZCz/7O+/W/X9VP0dvJ2W89Z33636+v63//fzDc00GZpcGC4FmHAVGNv/z',
  'QMQRFPB2EADv+ICLpmkZBwHTpouCYqZKCEQmDbAhxrB0GudObPqJjQWAECpyNbdiN09h7++++5XX/K9vyf2W91/63d6qq66+rpk+2z+x//3997UagMNMQdBLwc1iAC8MABBhzAAh//NC',
  'xBgYavIMANfqZEeMDyl1jAKw+IwIcE5A1aWwD0gB8QDgWiwLEEKAYRYW8ghQM1W7frfv21dX9fX/f+e/++rq/q/v2/v+tv1P33/q6v7dvzrvVV9a//38yzIvqBQjTOOJM+3jAaAD//NA',
  'xBIVMHYQAM/4ZPMDLAmjB+gk80a9IRMlOBkzBcQA8xWsTNeiNo1oxsMTAYGS9a1DNy9ad7l71uu1dXKchR02f93/dqrr5evp+S7aP7L///qPuwB212GA4DmEARGJImmSRWGt8on/80LE',
  'GBKYchgA7/iAmTyJGY1iDtmCfAaxoZUGnZaa5dZiwMFt12O3GI3ThlP9Mlb/9vf9///o6Oy37rPv7v11///+xVayAEAAWDQeCwehcdDAA/TDvZDDZGWAwacKMMAXAuzL4ZNoC07/80DE',
  'KRJIchgA7/iATDMMUw0GVRObJ5ZUFkfRTbb/9/f9/6v/6Ozs77e77vWq///7rxKGoJjHANQM6xjBOAZMJ8E4xkhWT4tsDN3QNsxKwLzF6PMW0ozvDjCwhLdMBfaZuGXe/vX//f/zQsQ6',
  'EgBuGADPuGQf/b9v/6vcr6KumjkP7IAAANNFCO///hE3Ii7SASAzBwYMVj0zAkDf/7OPTtU0vRjzDiCkNkdDf8852fMiCEN2uQ/LKcHO/719X29fR/b//+r+v//s+z+ygAACm//zQMRO',
  'EnBuIjTntoBv9bh/6/fcNTcZk9EvggefdGB0gcYgYASH7+Dmx9MPTNqx4XHSiU2nMB0pt/7P9X/X/9nb//+r6q7VDKJXBDP1KEM0Jg6IYK5BKDDE4ZNbPUzgzjwtgM4mcQnc//NCxF8P',
  'MGpNvsewgMLLA3KkDDIDQoVjVatZxQyGgRCxVIhLHU1E0l4Fg9GJVVW9ajAKHEyirzJWmEQEiQ0ECgUcmQLCL4l4i1INMFqkNweQ8iMjR0yM6WiH44BJRTNpkD0lcQLBCC5b//NAxH4R',
  'YKoUAMcSbX+pNKuN7sWWI3LFW6vUK6xSTEFNRTMuMTAwqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqr/80LEkxIw',
  '3bwIZgweqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqo=',
].join('');
const noise = [
  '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',
].join('');
module.exports = { tone, noise };
