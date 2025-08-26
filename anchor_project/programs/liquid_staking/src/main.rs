// fn main() {
//     let value = 10;

//     match value {
//         1 => println!("it's 1"),
//         2 => println!("it's 2"),
//         3 => println!("it's 3"),
//         _ => println!("some other number"),
//     }

//     let number = 1;

//     if number == 1 {
//         println!("it's 1")
//     } else if number == 2 {
//         println!("it's 2")
//     } else if number == 3 {
//         println!("it's 3")
//     } else {
//         println!("some other number")
//     }

//     let mut num = 100;

//     loop {
//         println!("{num}");
//         num = num - 10;
//         if num == 0 {
//             break;
//         }
//     }
//     println!("Done");

//     let mut integer = 1;

//     loop {
//         println!("{integer}");
//         integer = integer + 1;
//         if integer == 5 {
//             break;
//         }
//     }
//     println!("Done");

//     let mut _int = 5;

//     while _int > 0 {
//         println!("{_int}");
//         _int = _int - 1
//     }
//     println!("Done");

//     let col = Colour::Green;
//     print_colour(col);

//     let chocolate_drink = Drink {
//         flavor: Flavor::Chocolate,
//         ounces: 9.8,
//     };

//     let apple_drink = Drink {
//         flavor: Flavor::Apple,
//         ounces: 99.800,
//     };
//     drink_information(chocolate_drink);
//     drink_information(apple_drink);
// }

// #[warn(dead_code)]
// enum Colour {
//     Yellow,
//     Green,
//     White,
//     Purple,
//     Black,
//     Red,
// }

// fn print_colour(col: Colour) {
//     match col {
//         Colour::Black => println!("That's Colour black"),
//         Colour::Yellow => println!("That's Colour yellow"),
//         Colour::White => println!("That's Colour white"),
//         Colour::Purple => println!("That's Colour purple"),
//         Colour::Red => println!("That's Colour red"),
//         Colour::Green => println!("That's Colour green"),
//     }
// }
// #[derive(Clone)]
// pub struct Drink {
//     flavor: Flavor,
//     ounces: f64,
// }

// #[derive(Clone)]
// enum Flavor {
//     Apple,
//     Pineapple,
//     Vannila,
//     Strawberry,
//     Chocolate,
//     Watermelon,
// }

// fn drink_information(drink: Drink) {
//     match drink.flavor {
//         Flavor::Apple => println!("APPLE flavour"),
//         Flavor::Pineapple => println!("PINEAPPKE     flavour"),
//         Flavor::Vannila => println!("VANNILA flavour"),
//         Flavor::Strawberry => println!("STRAWBERRY flavour"),
//         Flavor::Chocolate => println!("CHOCOLATE flavour"),
//         Flavor::Watermelon => println!("WATERMELON flavour"),
//     }
//     println!("The drink flavour is {}", drink.ounces);
// }
fn main() {}
